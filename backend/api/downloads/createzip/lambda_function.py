# lambda_function.py
import os
import json
import logging
import zipfile
import tempfile
from datetime import datetime, timezone
from typing import Any, Dict, List, Tuple, Optional

import boto3
from botocore.exceptions import ClientError

logger = logging.getLogger()
logger.setLevel(logging.INFO)

s3 = boto3.client("s3")

# =========================
# Env
# =========================
SOURCE_BUCKET = os.environ.get("SOURCE_BUCKET", "")  # センサーデータ + __index/files.json があるバケット
ZIP_BUCKET = os.environ.get("ZIP_BUCKET", "")        # ZIPを保存するバケット（同一でもOK）
ZIP_PREFIX = os.environ.get("ZIP_PREFIX", "tmp-download/")  # ZIP格納先プレフィックス
ZIP_URL_EXPIRES = int(os.environ.get("ZIP_URL_EXPIRES", "900"))  # 署名付きURL有効期限（秒）
MAX_ITEMS = int(os.environ.get("MAX_ITEMS", "200"))  # 一括DL最大件数
SSE = os.environ.get("SSE", "AES256")                # "AES256" or ""

# files.json location (fixed)
FILES_INDEX_KEY = os.environ.get("FILES_INDEX_KEY", "__index/files.json")

# Optional: allow only some fileType(s)
ALLOWED_FILE_TYPES = os.environ.get("ALLOWED_FILE_TYPES", "csv").split(",")  # e.g. "csv,json"


class HttpError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _response(status_code: int, body: Dict[str, Any]) -> Dict[str, Any]:
    # ここは JSON を返すのが自然だけど、元コードに合わせて Content-Type はそのまま維持
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "text/csv; charset=utf-8",
            "Cache-Control": "no-store",
        },
        "body": json.dumps(body, ensure_ascii=False),
    }


def _require_env():
    if not SOURCE_BUCKET:
        raise HttpError(500, "MISSING_ENV", "SOURCE_BUCKET is not set")
    if not ZIP_BUCKET:
        raise HttpError(500, "MISSING_ENV", "ZIP_BUCKET is not set")
    if not FILES_INDEX_KEY:
        raise HttpError(500, "MISSING_ENV", "FILES_INDEX_KEY is not set")


def _parse_body(event: Dict[str, Any]) -> Dict[str, Any]:
    body = event.get("body")
    if body is None:
        return {}
    if event.get("isBase64Encoded"):
        import base64
        body = base64.b64decode(body).decode("utf-8", errors="replace")
    if isinstance(body, str):
        body = body.strip()
        if not body:
            return {}
        try:
            return json.loads(body)
        except json.JSONDecodeError:
            raise HttpError(400, "BAD_REQUEST", "Invalid JSON body")
    if isinstance(body, dict):
        return body
    raise HttpError(400, "BAD_REQUEST", "Invalid request body")


def _get_query_param(event: Dict[str, Any], key: str) -> Optional[str]:
    qs = event.get("queryStringParameters") or {}
    if not isinstance(qs, dict):
        return None
    v = qs.get(key)
    if isinstance(v, str):
        v = v.strip()
        return v if v else None
    return None


def _safe_zip_entry_name(name: str, used: set) -> str:
    """ZIP内のファイル名衝突回避（同名が複数来る可能性があるので(2)等を付ける）"""
    if name not in used:
        used.add(name)
        return name
    base, dot, ext = name.rpartition(".")
    if dot == "":
        base = name
        ext = ""
    i = 2
    while True:
        candidate = f"{base}({i})"
        if ext:
            candidate = f"{candidate}.{ext}"
        if candidate not in used:
            used.add(candidate)
            return candidate
        i += 1


def _head_object(bucket: str, key: str) -> Dict[str, Any]:
    try:
        return s3.head_object(Bucket=bucket, Key=key)
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "ClientError")
        if code in ("404", "NoSuchKey", "NotFound"):
            raise HttpError(404, "FILE_NOT_FOUND", f"Not found: {key}")
        if code in ("AccessDenied",):
            raise HttpError(403, "ACCESS_DENIED", "S3 access denied")
        logger.exception("head_object failed")
        raise HttpError(500, "S3_ERROR", "Failed to access S3 object")


def _download_to_file(bucket: str, key: str, dst_path: str):
    try:
        s3.download_file(bucket, key, dst_path)
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "ClientError")
        if code in ("404", "NoSuchKey", "NotFound"):
            raise HttpError(404, "FILE_NOT_FOUND", f"Not found: {key}")
        if code in ("AccessDenied",):
            raise HttpError(403, "ACCESS_DENIED", "S3 access denied")
        logger.exception("download_file failed")
        raise HttpError(500, "S3_ERROR", "Failed to download S3 object")


def _upload_zip(zip_path: str, zip_key: str):
    extra = {}
    if SSE:
        extra["ServerSideEncryption"] = SSE

    try:
        s3.upload_file(zip_path, ZIP_BUCKET, zip_key, ExtraArgs=extra if extra else None)
    except ClientError:
        logger.exception("upload_file failed")
        raise HttpError(500, "S3_ERROR", "Failed to upload zip")


def _presign_get_url(bucket: str, key: str, expires: int, file_name: Optional[str] = None) -> str:
    """
    file_name を指定すると Content-Disposition を付けて
    ブラウザの保存名を安定させられる（任意）。
    """
    params: Dict[str, Any] = {"Bucket": bucket, "Key": key}

    # 保存名を固定したい場合（任意）
    if file_name:
        # attachment; filename="xxx.csv"
        # ※日本語名を扱うなら RFC5987 など検討（ここではASCII前提）
        params["ResponseContentDisposition"] = f'attachment; filename="{file_name}"'

    try:
        return s3.generate_presigned_url(
            ClientMethod="get_object",
            Params=params,
            ExpiresIn=expires,
        )
    except ClientError:
        logger.exception("generate_presigned_url failed")
        raise HttpError(500, "PRESIGN_ERROR", "Failed to generate download url")


def _s3_get_json(bucket: str, key: str) -> Dict[str, Any]:
    try:
        resp = s3.get_object(Bucket=bucket, Key=key)
        raw = resp["Body"].read()
        return json.loads(raw)
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "ClientError")
        if code in ("404", "NoSuchKey", "NotFound"):
            raise HttpError(500, "INDEX_NOT_FOUND", f"files.json not found: s3://{bucket}/{key}")
        if code in ("AccessDenied",):
            raise HttpError(403, "ACCESS_DENIED", "S3 access denied (files.json)")
        logger.exception("get_object(files.json) failed")
        raise HttpError(500, "S3_ERROR", "Failed to read files index")
    except json.JSONDecodeError:
        raise HttpError(500, "INDEX_BROKEN", "files.json is not valid JSON")


def _build_fileid_map(index_json: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    items = index_json.get("items", [])
    if not isinstance(items, list):
        raise HttpError(500, "INDEX_BROKEN", "files.json.items must be a list")

    m: Dict[str, Dict[str, Any]] = {}
    for it in items:
        if not isinstance(it, dict):
            continue
        fid = it.get("fileId")
        if isinstance(fid, str) and fid:
            m[fid] = it
    return m


def _is_allowed_file_type(file_type: str) -> bool:
    ft = (file_type or "").strip().lower()
    allowed = [x.strip().lower() for x in (ALLOWED_FILE_TYPES or []) if x.strip()]
    # 設定が空なら制限しない
    if not allowed:
        return True
    # file_type が空なら許可（=制限したいなら index 側が必ず埋める運用に）
    if not ft:
        return True
    return ft in allowed


def _resolve_by_fileid(fileid_map: Dict[str, Dict[str, Any]], fid: str) -> Tuple[str, str]:
    meta = fileid_map.get(fid)
    if not meta:
        raise HttpError(404, "FILEID_NOT_FOUND", f"fileId not found in index: {fid}")

    file_type = (meta.get("fileType") or "").lower()
    if not _is_allowed_file_type(file_type):
        raise HttpError(400, "VALIDATION_ERROR", f"fileType not allowed: {file_type}")

    # IMPORTANT: meta["path"] is FULL S3 KEY in your files.json
    key = (meta.get("path") or "").lstrip("/")
    name = (meta.get("name") or "").lstrip("/")
    if not key or not name:
        raise HttpError(500, "INDEX_BROKEN", f"Index entry missing path/name for fileId: {fid}")

    return key, name


def _handle_get_download_file(event: Dict[str, Any]) -> Dict[str, Any]:
    """
    GET /downloads/file?fileId=...

    response:
      { downloadUrl, key, fileName, expiresIn }
    """
    fid = _get_query_param(event, "fileId")
    if not fid:
        raise HttpError(400, "VALIDATION_ERROR", "query parameter 'fileId' is required")

    # files.json から解決
    index_json = _s3_get_json(SOURCE_BUCKET, FILES_INDEX_KEY)
    fileid_map = _build_fileid_map(index_json)

    s3_key, file_name = _resolve_by_fileid(fileid_map, fid)

    # 存在確認（早期に404にしたい場合）
    _head_object(SOURCE_BUCKET, s3_key)

    url = _presign_get_url(SOURCE_BUCKET, s3_key, ZIP_URL_EXPIRES, file_name=file_name)

    return _response(
        200,
        {
            "downloadUrl": url,
            "key": s3_key,
            "fileName": file_name,
            "expiresIn": ZIP_URL_EXPIRES,
        },
    )


def _handle_post_create_zip(event: Dict[str, Any]) -> Dict[str, Any]:
    """
    POST /downloads/create-zip
    """
    payload = _parse_body(event)
    items = payload.get("items")

    if not isinstance(items, list) or len(items) == 0:
        raise HttpError(400, "VALIDATION_ERROR", "items は1件以上指定してください。")
    if len(items) > MAX_ITEMS:
        raise HttpError(400, "VALIDATION_ERROR", f"items は最大 {MAX_ITEMS} 件までです。")

    # Load files.json once (needed for any fileId resolution)
    index_json = _s3_get_json(SOURCE_BUCKET, FILES_INDEX_KEY)
    fileid_map = _build_fileid_map(index_json)

    keys: List[Dict[str, str]] = []
    for it in items:
        if not isinstance(it, dict):
            raise HttpError(400, "VALIDATION_ERROR", "items[] は object である必要があります。")

        fid = it.get("fileId")
        if isinstance(fid, str) and fid:
            s3_key, file_name = _resolve_by_fileid(fileid_map, fid)
            keys.append({"key": s3_key, "name": file_name})
            continue

        # 旧仕様の path+name はこのLambdaでは使わない方針ならここで弾くのもアリ
        # 今回は元コード互換のため残しておく
        path = (it.get("path") or "").lstrip("/")
        name = (it.get("name") or "").lstrip("/")
        if not path or not name:
            raise HttpError(400, "VALIDATION_ERROR", "items[].fileId または items[].path/items[].name の指定が必要です。")

        if path.endswith("/" + name) or path.endswith(name):
            s3_key = path
            keys.append({"key": s3_key, "name": name})
            continue

        if not path.endswith("/"):
            path += "/"
        s3_key = f"{path}{name}"
        keys.append({"key": s3_key, "name": name})

    # Existence check (fast-fail)
    for k in keys:
        _head_object(SOURCE_BUCKET, k["key"])

    now = datetime.now(timezone.utc)
    ts = now.strftime("%Y%m%d%H%M%S")
    zip_name = f"cfp-sensordata-{ts}.zip"
    zip_key = f"{ZIP_PREFIX.rstrip('/')}/{zip_name}"

    used_names = set()
    with tempfile.TemporaryDirectory() as td:
        zip_path = os.path.join(td, zip_name)

        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for i, k in enumerate(keys, start=1):
                s3_key = k["key"]
                original_name = k["name"]
                entry_name = _safe_zip_entry_name(original_name, used_names)

                tmp_file = os.path.join(td, f"__dl_{i}")
                _download_to_file(SOURCE_BUCKET, s3_key, tmp_file)

                zf.write(tmp_file, arcname=entry_name)

        _upload_zip(zip_path, zip_key)

    url = _presign_get_url(ZIP_BUCKET, zip_key, ZIP_URL_EXPIRES, file_name=zip_name)

    return _response(
        200,
        {
            "downloadUrl": url,
            "zipKey": zip_key,
            "expiresIn": ZIP_URL_EXPIRES,
        },
    )


def lambda_handler(event, context):
    """
    - POST /downloads/create-zip
    - GET  /downloads/file?fileId=...
    """
    try:
        _require_env()

        http = event.get("requestContext", {}).get("http", {}) or {}
        method = (http.get("method") or "").upper()
        raw_path = http.get("path") or event.get("rawPath") or ""

        # ルーティング（API Gateway HTTP API を想定）
        if method == "GET" and raw_path.endswith("/downloads/file"):
            return _handle_get_download_file(event)

        if method == "POST" and raw_path.endswith("/downloads/create-zip"):
            return _handle_post_create_zip(event)

        # 想定外
        return _response(404, {"error": {"code": "NOT_FOUND", "message": f"Route not found: {method} {raw_path}"}})

    except HttpError as he:
        return _response(he.status, {"error": {"code": he.code, "message": he.message}})
    except Exception:
        logger.exception("Unhandled error")
        return _response(500, {"error": {"code": "INTERNAL_ERROR", "message": "内部エラーが発生しました。"}})
