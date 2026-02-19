# lambda_function.py
import os
import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, Optional

import boto3
from botocore.exceptions import ClientError

logger = logging.getLogger()
logger.setLevel(logging.INFO)

s3 = boto3.client("s3")

# Env
TARGET_BUCKET = os.environ.get("TARGET_BUCKET", "")  # 例: cfp-s3-data-management
INDEX_KEY = os.environ.get("INDEX_KEY", "__index/files.json")  # 固定でOKなら不要


class HttpError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _response(status_code: int, body: Dict[str, Any], headers: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    base_headers = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
    }
    if headers:
        base_headers.update(headers)

    return {
        "statusCode": status_code,
        "headers": base_headers,
        "body": json.dumps(body, ensure_ascii=False),
    }


def _require_env():
    if not TARGET_BUCKET:
        raise HttpError(500, "MISSING_ENV", "TARGET_BUCKET is not set")


def _get_object_json(bucket: str, key: str) -> Dict[str, Any]:
    try:
        res = s3.get_object(Bucket=bucket, Key=key)
        raw = res["Body"].read().decode("utf-8", errors="replace")
        return json.loads(raw)
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "ClientError")
        if code in ("NoSuchKey", "NoSuchBucket"):
            raise HttpError(404, "INDEX_NOT_FOUND", f"{key} not found")
        if code in ("AccessDenied",):
            raise HttpError(403, "ACCESS_DENIED", "S3 access denied")
        logger.exception("S3 get_object failed")
        raise HttpError(500, "S3_ERROR", "Failed to read index file")
    except json.JSONDecodeError:
        raise HttpError(500, "INDEX_INVALID_JSON", "files.json is not valid JSON")


def _validate_index_shape(data: Dict[str, Any]) -> Dict[str, Any]:
    """
    最低限の形だけチェックして、そのまま返す。
    必要なら items を整形/フィルタしてもOK。
    """
    if not isinstance(data, dict):
        raise HttpError(500, "INDEX_INVALID", "files.json root must be an object")

    items = data.get("items")
    if items is None:
        # 互換用：itemsが無いケースは空配列にする
        data["items"] = []
        items = data["items"]

    if not isinstance(items, list):
        raise HttpError(500, "INDEX_INVALID", "items must be an array")

    # generatedAt が無いなら補完（任意）
    if not data.get("generatedAt"):
        data["generatedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    return data


def lambda_handler(event, context):
    """
    GET /files
    Returns: files.json content
    """
    try:
        _require_env()

        # HTTP method check (optional)
        method = event.get("requestContext", {}).get("http", {}).get("method")
        if method and method.upper() != "GET":
            return _response(405, {"error": {"code": "METHOD_NOT_ALLOWED", "message": "GET のみ対応です。"}})

        data = _get_object_json(TARGET_BUCKET, INDEX_KEY)
        data = _validate_index_shape(data)

        return _response(200, data)

    except HttpError as he:
        return _response(he.status, {"error": {"code": he.code, "message": he.message}})
    except Exception:
        logger.exception("Unhandled error")
        return _response(500, {"error": {"code": "INTERNAL_ERROR", "message": "内部エラーが発生しました。"}})
