# -*- coding: utf-8 -*-
"""
ETL Lambda: finish.txt -> read CSVs under session -> group & ETL -> write outputs -> update __index/files.json with DynamoDB lock

Updates in this version:
- Input CSVs may NOT have a header row. We treat all rows as data and apply EXPECTED_INPUT_HEADER.
- If a header row is present (rare/mixed), we detect it and skip it.
- "etl_" diff columns are added ONLY for columns whose header contains "積算有効電力量" (matches the required final header).
- Output CSV header is deterministic and can be validated against EXPECTED_OUTPUT_HEADER.
- Numeric formatting: for all numeric cells except specified fixed columns, and columns containing "力率" or "周波数",
  format to FORMAT_DECIMALS decimals with trailing zeros (e.g., 1 -> 1.00).
"""

import os
import io
import csv
import json
import uuid
import time
import logging
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Tuple, Optional

import boto3
from botocore.exceptions import ClientError

# =========================================================
# Logger / Clients
# =========================================================
logger = logging.getLogger()
logger.setLevel(os.environ.get("LOG_LEVEL", "INFO"))

s3 = boto3.client("s3")
ddb = boto3.client("dynamodb")

# =========================================================
# Env
# =========================================================
OUTPUT_BUCKET = os.environ["OUTPUT_BUCKET"]
INDEX_KEY = os.environ.get("INDEX_KEY", "__index/files.json")

LOCK_TABLE_NAME = os.environ.get("LOCK_TABLE_NAME", "")
LOCK_ID = os.environ.get("LOCK_ID", "filesIndex")
LOCK_TTL_SEC = int(os.environ.get("LOCK_TTL_SEC", "30"))

ROLLOVER_MAX = float(os.environ.get("ROLLOVER_MAX", "10000"))
ROLLOVER_THRESHOLD_RATIO = float(os.environ.get("ROLLOVER_THRESHOLD_RATIO", "0.8"))
FORMAT_DECIMALS = int(os.environ.get("FORMAT_DECIMALS", "2"))

# "履歴日時" は固定フォーマット
HISTORY_FMT = "%Y/%m/%d %H:%M:%S"

# =========================================================
# Expected headers (input has NO header row; output must match)
# =========================================================
EXPECTED_INPUT_HEADER: List[str] = [
    "取得日時","履歴日時","ページ番号","レコード番号",
    "有効電力1(1秒値)(60秒目値)","有効電力量1(1秒値)(60秒目値)","積算有効電力量1(60秒値)","遅れ無効電力1(1秒値)(60秒目値)","遅れ無効電力量1(1秒値)(60秒目値)","積算遅れ無効電力量1(60秒値)","進み無効電力1(1秒値)(60秒目値)","進み無効電力量1(1秒値)(60秒目値)","積算進み無効電力量1(60秒値)","回生電力1(1秒値)(60秒目値)","回生電力量1(1秒値)(60秒目値)","回生無効電力量1(60秒値)","最大有効電力1(瞬時値)","最大無効電力1(瞬時値)","電流1(1秒値)","力率1(1秒値)",
    "有効電力2(1秒値)(60秒目値)","有効電力量2(1秒値)(60秒目値)","積算有効電力量2(60秒値)","遅れ無効電力2(1秒値)(60秒目値)","遅れ無効電力量2(1秒値)(60秒目値)","積算遅れ無効電力量2(60秒値)","進み無効電力2(1秒値)(60秒目値)","進み無効電力量2(1秒値)(60秒目値)","積算進み無効電力量2(60秒値)","回生電力2(1秒値)(60秒目値)","回生電力量2(1秒値)(60秒目値)","回生電力量2(60秒値)","最大有効電力2(瞬時値)","最大無効電力2(瞬時値)","電流2(1秒値)","力率2(1秒値)",
    "有効電力12(1秒値)(60秒目値)","有効電力量12(1秒値)(60秒目値)","積算有効電力量12(60秒値)","遅れ無効電力12(1秒値)(60秒目値)","遅れ無効電力量12(1秒値)(60秒目値)","積算遅れ無効電力量12(60秒値)","進み無効電力12(1秒値)(60秒目値)","進み無効電力量12(1秒値)(60秒目値)","積算進み無効電力量12(60秒値)","回生電力12(1秒値)(60秒目値)","回生電力量12(1秒値)(60秒目値)","積算回生電力量12(60秒値)","最大有効電力12(瞬時値)","最大無効電力12(瞬時値)","電流12(1秒値)","力率12(1秒値)",
    "有効電力3(1秒値)(60秒目値)","有効電力量3(1秒値)(60秒目値)","積算有効電力量3(60秒値)","遅れ無効電力3(1秒値)(60秒目値)","遅れ無効電力量3(1秒値)(60秒目値)","積算遅れ無効電力量3(60秒値)","進み無効電力3(1秒値)(60秒目値)","進み無効電力量3(1秒値)(60秒目値)","積算進み無効電力量3(60秒値)","回生電力3(1秒値)(60秒目値)","回生電力量3(1秒値)(60秒目値)","積算回生電力量3(60秒値)","最大有効電力3(瞬時値)","最大無効電力3(瞬時値)","電流3(1秒値)","力率3(1秒値)",
    "有効電力4(1秒値)(60秒目値)","有効電力量4(1秒値)(60秒目値)","積算有効電力量4(60秒値)","遅れ無効電力4(1秒値)(60秒目値)","遅れ無効電力量4(1秒値)(60秒目値)","積算遅れ無効電力量4(60秒値)","進み無効電力4(1秒値)(60秒目値)","進み無効電力量4(1秒値)(60秒目値)","積算進み無効電力量4(60秒値)","回生電力4(1秒値)(60秒目値)","回生電力量4(1秒値)(60秒目値)","積算回生電力量4(60秒値)","最大有効電力4(瞬時値)","最大無効電力4(瞬時値)","電流4(1秒値)","力率4(1秒値)",
    "有効電力34(1秒値)(60秒目値)","有効電力量34(1秒値)(60秒目値)","積算有効電力量34(60秒値)","遅れ無効電力34(1秒値)(60秒目値)","遅れ無効電力量34(1秒値)(60秒目値)","積算遅れ無効電力量34(60秒値)","進み無効電力34(1秒値)(60秒目値)","進み無効電力量34(1秒値)(60秒目値)","積算進み無効電力量34(60秒値)","回生電力34(1秒値)(60秒目値)","回生電力量34(1秒値)(60秒目値)","積算回生電力量34(60秒値)","最大有効電力34(瞬時値)","最大無効電力34(瞬時値)","電流34(1秒値)","力率34(1秒値)",
    "電圧1(1秒値)","電圧2(1秒値)","電圧12(1秒値)","周波数(1秒値)",
]

def build_expected_output_header(input_header: List[str]) -> List[str]:
    out: List[str] = []
    for name in input_header:
        out.append(name)

        # 既に etl_ なら追加しない
        if name.startswith("etl_"):
            continue

        if "積算有効電力量" in name:
            out.append(f"etl_{name}")

    return out

EXPECTED_OUTPUT_HEADER: List[str] = build_expected_output_header(EXPECTED_INPUT_HEADER)


# =========================================================
# Helpers: S3 path
# =========================================================
def parse_finish_key(key: str) -> Tuple[str, str, str, str, str, str]:
    """
    {facility}/{yyyy}/{mm}/{dd}/{session_id}/finish.txt
    """
    parts = key.split("/")
    if len(parts) < 6 or parts[-1] != "finish.txt":
        raise ValueError(f"Not finish.txt key: {key}")

    facility = parts[0]
    yyyy, mm, dd = parts[1], parts[2], parts[3]
    session_id = parts[4]
    session_prefix = "/".join(parts[:-1]) + "/"  # .../{session_id}/
    return facility, yyyy, mm, dd, session_id, session_prefix


def list_csv_keys(bucket: str, prefix: str) -> List[str]:
    keys: List[str] = []
    token = None
    while True:
        kwargs = {"Bucket": bucket, "Prefix": prefix, "MaxKeys": 1000}
        if token:
            kwargs["ContinuationToken"] = token
        resp = s3.list_objects_v2(**kwargs)
        for obj in resp.get("Contents", []):
            k = obj["Key"]
            if k.lower().endswith(".csv"):
                keys.append(k)
        if resp.get("IsTruncated"):
            token = resp.get("NextContinuationToken")
        else:
            break
    return keys


def s3_get_text(bucket: str, key: str) -> str:
    resp = s3.get_object(Bucket=bucket, Key=key)
    return resp["Body"].read().decode("utf-8-sig", errors="replace")


def s3_put_text(bucket: str, key: str, text: str, content_type: str = "text/csv") -> None:
    s3.put_object(
        Bucket=bucket,
        Key=key,
        Body=text.encode("utf-8-sig"),
        ContentType=content_type,
    )


def s3_get_json(bucket: str, key: str) -> Optional[dict]:
    try:
        resp = s3.get_object(Bucket=bucket, Key=key)
        return json.loads(resp["Body"].read().decode("utf-8", errors="replace"))
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "")
        if code in ("NoSuchKey", "404"):
            return None
        raise


def s3_put_json(bucket: str, key: str, obj: dict) -> None:
    s3.put_object(
        Bucket=bucket,
        Key=key,
        Body=json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8"),
        ContentType="application/json",
    )


# =========================================================
# CSV helpers (headerless input supported)
# =========================================================
def _looks_like_header_row(row: List[str]) -> bool:
    # If a file unexpectedly contains header, detect by key column names
    joined = ",".join([c.strip().strip('"') for c in row])
    return ("履歴日時" in joined) and ("取得日時" in joined)

def read_csv_headerless(text: str) -> List[List[str]]:
    """
    Returns all rows as data.
    If a header row is present, it is removed.
    """
    f = io.StringIO(text)
    reader = csv.reader(f)
    rows = [r for r in reader if r]
    if not rows:
        raise RuntimeError("empty csv")
    if _looks_like_header_row(rows[0]):
        return rows[1:]
    return rows

def write_csv_text(header: List[str], rows: List[List[str]]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(header)
    for r in rows:
        w.writerow(r)
    return buf.getvalue()


# =========================================================
# Time / parsing
# =========================================================
def parse_history_dt_to_minute(s: str) -> datetime:
    """
    履歴日時: YYYY/MM/DD hh:mm:ss 固定
    ss を 00 に丸める（要件）
    """
    t = (s or "").strip().strip('"')
    dt = datetime.strptime(t, HISTORY_FMT)
    return dt.replace(second=0, microsecond=0)


def fmt_yyyymmddhh(dt: datetime) -> str:
    return dt.strftime("%Y%m%d%H")


# =========================================================
# Filename parsing
# input filename:
#   {sensorModel?}_{sensorId}_{YYYYMMDDhhmmss}_{datacycle}.csv
# sensorModel is optional (future removal)
# output filename:
#   {prefix}{sensor_id}_{finish_YYYYMMDDhhmmss}_{fmt_yyyymmddhh(start)}_{fmt_yyyymmddhh(end)}_{datacycle}.csv
# =========================================================
def parse_input_filename(filename: str) -> Tuple[Optional[str], str, str, str]:
    base = filename.rsplit("/", 1)[-1]
    if not base.lower().endswith(".csv"):
        raise ValueError("not csv")
    stem = base[:-4]
    parts = stem.split("_")

    if len(parts) == 4:
        sensor_model, sensor_id, ymdhms, datacycle = parts
        return sensor_model, sensor_id, ymdhms, datacycle
    elif len(parts) == 3:
        sensor_id, ymdhms, datacycle = parts
        return None, sensor_id, ymdhms, datacycle
    else:
        raise ValueError(f"invalid filename pattern: {base}")


def get_finish_ymdhms(bucket: str, finish_key: str) -> str:
    """
    finish.txt の S3 LastModified を YYYYMMDDhhmmss(UTC) で返す。
    """
    resp = s3.head_object(Bucket=bucket, Key=finish_key)
    last_modified = resp["LastModified"]  # datetime (tz-aware)
    if last_modified.tzinfo is None:
        last_modified = last_modified.replace(tzinfo=timezone.utc)
    return last_modified.astimezone(timezone.utc).strftime("%Y%m%d%H%M%S")


def build_output_filename(
    sensor_model: Optional[str],
    sensor_id: str,
    finish_ymdhms: str,
    start: datetime,
    end: datetime,
    datacycle: str,
) -> str:
    prefix = f"{sensor_model}_" if sensor_model else ""
    return (
        f"{prefix}{sensor_id}_{finish_ymdhms}_"
        f"{fmt_yyyymmddhh(start)}_{fmt_yyyymmddhh(end)}_{datacycle}.csv"
    )


# =========================================================
# Formatting (fixed decimals)
# =========================================================
def format_rows_fixed_decimals(header: List[str], rows: List[List[str]]) -> List[List[str]]:
    """
    力率・周波数以外の「数値に変換できるセル」を小数点第N位まで 0 埋め表示に統一する。

    ただし、下記の列は“絶対に変更しない”:
      - 取得日時
      - 履歴日時
      - ページ番号
      - レコード番号

    さらに、ヘッダー名に「力率」または「周波数」を含む列は除外する。
    """
    exclude_names_exact = {
        "取得日時",
        "履歴日時",
        "ページ番号",
        "レコード番号",
    }

    exclude_idx = set()
    for i, name in enumerate(header):
        if name in exclude_names_exact:
            exclude_idx.add(i)
        elif ("力率" in name) or ("周波数" in name):
            exclude_idx.add(i)

    col_len = len(header)
    out: List[List[str]] = []

    for r in rows:
        rr = r + [""] * (col_len - len(r)) if len(r) < col_len else r[:]

        for i in range(col_len):
            if i in exclude_idx:
                continue

            cell = rr[i]
            t = (cell or "").strip().strip('"')
            if t == "":
                continue

            try:
                num = float(t)
            except ValueError:
                continue

            rr[i] = f"{num:.{FORMAT_DECIMALS}f}"

        out.append(rr)

    return out


# =========================================================
# ETL core
# =========================================================
def detect_cumulative_energy_cols(header: List[str]) -> List[int]:
    """
    対象列：ヘッダー名に「積算有効電力量」を含む列のみ
    ※最終ヘッダーの仕様に合わせる
    """
    return [i for i, name in enumerate(header) if ("積算有効電力量" in name) and (not name.startswith("etl_"))]


def to_float_or_none(s: str) -> Optional[float]:
    t = (s or "").strip().strip('"')
    if t == "":
        return None
    try:
        return float(t)
    except ValueError:
        return None

def etl_group(rows: List[List[str]], header: List[str], datacycle: str) -> Tuple[List[str], List[List[str]], datetime, datetime]:
    """
    ETL rules:
    - Parse 履歴日時 (YYYY/MM/DD HH:MM:SS)
    - If datacycle != "00": round seconds down to 00 (minute-granularity)
      If datacycle == "00": keep seconds as-is (realtime) and KEEP ALL rows (no minute dedup by rounding)
    - Sort by 履歴日時 asc
    - Dedup:
        - datacycle == "00": dedup ONLY exact same datetime (same second) => keep first
        - datacycle != "00": after rounding, same-minute rows become same datetime => keep first (same as before)
    - Diff for cumulative energy columns (積算有効電力量*), only when continuous:
        - first row of a segment => diff 0
        - rollover: prev>cur and prev>=MAX*ratio => (MAX-prev)+cur
        - abnormal reset: prev>cur and prev<MAX*ratio => 0
      Note: For datacycle == "00", we STILL add etl_ columns but diff is always 0 (realtime rule).
    - Output header: insert etl_ column RIGHT AFTER each "積算有効電力量" column.
    """
    try:
        hist_idx = header.index("履歴日時")
    except ValueError:
        raise RuntimeError('CSV header must include "履歴日時"')

    col_len = len(header)

    # target cumulative energy columns
    target_idxs = detect_cumulative_energy_cols(header)
    target_set = set(target_idxs)

    # output header (etl_ inserted right after each target col)
    out_header = build_expected_output_header(header)

    # Validate output header spec (best-effort)
    if header == EXPECTED_INPUT_HEADER and out_header != EXPECTED_OUTPUT_HEADER:
        raise RuntimeError("Output header does not match EXPECTED_OUTPUT_HEADER. Check header spec.")

    # ---------------------------------------------------------
    # ① Parse datetime (conditionally round) and normalize rows
    # ---------------------------------------------------------
    items: List[Tuple[datetime, List[str]]] = []
    for r in rows:
        # strict length normalization (avoid column shift)
        if len(r) < col_len:
            r = r + [""] * (col_len - len(r))
        elif len(r) > col_len:
            r = r[:col_len]

        raw = (r[hist_idx] or "").strip().strip('"')
        dt = datetime.strptime(raw, HISTORY_FMT)

        # round only for non-realtime
        if datacycle != "00":
            dt = dt.replace(second=0, microsecond=0)

        # overwrite as normalized string
        r[hist_idx] = dt.strftime(HISTORY_FMT)

        items.append((dt, r))

    if not items:
        raise RuntimeError("no rows")

    # ---------------------------------------------------------
    # ③ sort
    # ---------------------------------------------------------
    items.sort(key=lambda x: x[0])

    # ---------------------------------------------------------
    # ④ dedup keep first (exact same dt after normalization)
    #     - datacycle != "00": dt is minute-granularity so this removes same-minute duplicates
    #     - datacycle == "00": dt includes seconds so this removes only true duplicates
    # ---------------------------------------------------------
    ordered: List[Tuple[datetime, List[str]]] = []
    last_dt: Optional[datetime] = None
    for dt, r in items:
        if last_dt is None or dt != last_dt:
            ordered.append((dt, r))
            last_dt = dt
        # else: drop duplicates (keep first)

    if not ordered:
        raise RuntimeError("no rows after dedup")

    meas_start = ordered[0][0]
    meas_end = ordered[-1][0]

    # ---------------------------------------------------------
    # datacycle "00": realtime => keep all rows, but etl_ columns are added (all 0)
    # ---------------------------------------------------------
    if datacycle == "00":
        out_rows: List[List[str]] = []
        for _, r in ordered:
            row_out: List[str] = []
            for i in range(col_len):
                row_out.append(r[i])
                if i in target_set:
                    row_out.append("0")
            out_rows.append(row_out)

        out_rows = format_rows_fixed_decimals(out_header, out_rows)
        return out_header, out_rows, meas_start, meas_end

    # ---------------------------------------------------------
    # datacycle minutes for continuity check
    # ---------------------------------------------------------
    try:
        cycle_min = int(datacycle)
    except ValueError:
        raise RuntimeError(f"invalid datacycle: {datacycle} (expected digits like '01','05','10','00')")

    if cycle_min <= 0:
        cycle_min = 1

    step = timedelta(minutes=cycle_min)

    out_rows: List[List[str]] = []
    prev_dt: Optional[datetime] = None
    prev_vals: Dict[int, Optional[float]] = {}

    for dt, r in ordered:
        continuous = (prev_dt is not None and (dt - prev_dt) == step)

        diffs_by_idx: Dict[int, str] = {}

        for idx in target_idxs:
            cur = to_float_or_none(r[idx])

            if (not continuous) or prev_dt is None:
                diffs_by_idx[idx] = "0"
            else:
                prev = prev_vals.get(idx)
                if prev is None or cur is None:
                    diffs_by_idx[idx] = "0"
                else:
                    if prev <= cur:
                        diffs_by_idx[idx] = str(cur - prev)
                    else:
                        if prev >= (ROLLOVER_MAX * ROLLOVER_THRESHOLD_RATIO):
                            diffs_by_idx[idx] = str((ROLLOVER_MAX - prev) + cur)
                        else:
                            diffs_by_idx[idx] = "0"

            prev_vals[idx] = cur

        # build output row with inline etl_ insertion
        row_out: List[str] = []
        for i in range(col_len):
            row_out.append(r[i])
            if i in target_set:
                row_out.append(diffs_by_idx.get(i, "0"))

        out_rows.append(row_out)
        prev_dt = dt

    out_rows = format_rows_fixed_decimals(out_header, out_rows)
    return out_header, out_rows, meas_start, meas_end

# =========================================================
# DynamoDB Lock
# =========================================================
def _now_epoch() -> int:
    return int(datetime.now(timezone.utc).timestamp())


def acquire_lock(owner: str, retry_delays: List[float]) -> bool:
    if not LOCK_TABLE_NAME:
        logger.warning("LOCK_TABLE_NAME is empty; skip locking (NOT recommended)")
        return True

    for delay in [0.0] + retry_delays:
        if delay > 0:
            time.sleep(delay)

        now = _now_epoch()
        exp = now + LOCK_TTL_SEC

        try:
            ddb.update_item(
                TableName=LOCK_TABLE_NAME,
                Key={"lockId": {"S": LOCK_ID}},
                UpdateExpression="SET expiresAt = :exp, #o = :owner",
                ConditionExpression="attribute_not_exists(lockId) OR expiresAt < :now",
                ExpressionAttributeNames={"#o": "owner"},
                ExpressionAttributeValues={
                    ":exp": {"N": str(exp)},
                    ":owner": {"S": owner},
                    ":now": {"N": str(now)},
                },
            )
            return True
        except ClientError as e:
            code = e.response.get("Error", {}).get("Code", "")
            if code == "ConditionalCheckFailedException":
                continue
            raise

    return False


def release_lock(owner: str) -> None:
    if not LOCK_TABLE_NAME:
        return
    try:
        ddb.delete_item(
            TableName=LOCK_TABLE_NAME,
            Key={"lockId": {"S": LOCK_ID}},
            ConditionExpression="#o = :owner",
            ExpressionAttributeNames={"#o": "owner"},
            ExpressionAttributeValues={":owner": {"S": owner}},
        )
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "")
        if code == "ConditionalCheckFailedException":
            return
        logger.warning("release_lock failed: %s", e)


# =========================================================
# __index/files.json diff update
# =========================================================
def upsert_files_index(output_bucket: str, index_key: str, updated_paths: List[dict]) -> None:
    """
    updated_paths: list of {path,name,sizeBytes,updatedAt,fileType,agentId}
    - existing items are kept
    - same path => update fields (keep fileId)
    - new path => add new item with new uuid
    """
    doc = s3_get_json(output_bucket, index_key) or {
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "items": []
    }

    items = doc.get("items") or []
    by_path: Dict[str, dict] = {it.get("path"): it for it in items if isinstance(it, dict) and it.get("path")}

    for u in updated_paths:
        path = u["path"]
        if path == index_key:
            continue

        if path in by_path:
            it = by_path[path]
            it["agentId"] = u.get("agentId", it.get("agentId"))
            it["fileType"] = u.get("fileType", it.get("fileType"))
            it["name"] = u.get("name", it.get("name"))
            it["sizeBytes"] = u.get("sizeBytes", it.get("sizeBytes"))
            it["updatedAt"] = u.get("updatedAt", it.get("updatedAt"))
        else:
            by_path[path] = {
                "fileId": str(uuid.uuid4()),
                "agentId": u.get("agentId", "ROOT"),
                "fileType": u.get("fileType", "csv"),
                "path": path,
                "name": u.get("name", path.rsplit("/", 1)[-1]),
                "sizeBytes": int(u.get("sizeBytes", 0)),
                "updatedAt": u.get("updatedAt", datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")),
            }

    new_items = list(by_path.values())
    new_items.sort(key=lambda x: x.get("path", ""))

    doc["generatedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    doc["items"] = new_items

    s3_put_json(output_bucket, index_key, doc)


# =========================================================
# Handler
# =========================================================
def lambda_handler(event, context):
    """
    StepFunctions payload:
      {
        "bucket": "<input-bucket>",
        "key": "<finish.txt key>"
      }
    """
    bucket = event.get("bucket")
    key = event.get("key")
    if not bucket or not key:
        raise ValueError("Missing bucket/key in event payload")

    facility, yyyy, mm, dd, session_id, session_prefix = parse_finish_key(key)
    logger.info("start ETL: bucket=%s, finishKey=%s, sessionPrefix=%s", bucket, key, session_prefix)
    finish_ymdhms = get_finish_ymdhms(bucket, key)

    csv_keys = list_csv_keys(bucket, session_prefix)
    if not csv_keys:
        logger.info("No CSV under session: %s", session_prefix)
        return {"status": "ok", "message": "no csv", "session_prefix": session_prefix}

    groups: Dict[Tuple[Optional[str], str, str], List[str]] = {}
    ignored = 0

    for k in csv_keys:
        fname = k.rsplit("/", 1)[-1]
        try:
            sensor_model, sensor_id, _ymdhms, datacycle = parse_input_filename(fname)
        except Exception:
            ignored += 1
            continue
        groups.setdefault((sensor_model, sensor_id, datacycle), []).append(k)

    out_prefix = f"{facility}/{yyyy}/{mm}/{dd}/"

    outputs: List[dict] = []
    errors: List[dict] = []

    for (sensor_model, sensor_id, datacycle), keys_in_group in groups.items():
        try:
            merged_rows: List[List[str]] = []

            # Input header is fixed (headerless input)
            merged_header: List[str] = EXPECTED_INPUT_HEADER

            # ① read+merge all CSVs for group
            for k in sorted(keys_in_group):
                text = s3_get_text(bucket, k)
                rows = read_csv_headerless(text)
                merged_rows.extend(rows)

            # ②〜⑥ ETL
            out_header, out_rows, start_dt, end_dt = etl_group(merged_rows, merged_header, datacycle)

            # Enforce header spec when using EXPECTED_INPUT_HEADER
            if merged_header == EXPECTED_INPUT_HEADER and out_header != EXPECTED_OUTPUT_HEADER:
                raise RuntimeError("Output header mismatch against EXPECTED_OUTPUT_HEADER")

            # ⑦ write output
            # output name rule:
            # {prefix}{sensor_id}_{finish_YYYYMMDDhhmmss}_{startHH}_{endHH}_{datacycle}.csv
            out_name = build_output_filename(
                sensor_model=sensor_model,
                sensor_id=sensor_id,
                finish_ymdhms=finish_ymdhms,
                start=start_dt,
                end=end_dt,
                datacycle=datacycle,
            )
            out_key = out_prefix + out_name

            out_csv = write_csv_text(out_header, out_rows)
            s3_put_text(OUTPUT_BUCKET, out_key, out_csv, content_type="text/csv")

            updated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            size_bytes = len(out_csv.encode("utf-8-sig"))

            outputs.append({
                "path": out_key,
                "name": out_name,
                "sizeBytes": size_bytes,
                "updatedAt": updated_at,
                "fileType": "csv",
                "agentId": facility,
            })

        except Exception as e:
            logger.exception("Failed group sensorId=%s datacycle=%s", sensor_id, datacycle)
            errors.append({"sensorId": sensor_id, "datacycle": datacycle, "error": str(e)})

    # ⑧ __index/files.json diff update (with lock + retry)
    owner = getattr(context, "aws_request_id", str(uuid.uuid4()))
    retry_delays = [0.5, 1.0, 2.0]

    index_updated = False
    index_skipped = False

    try:
        got = acquire_lock(owner, retry_delays=retry_delays)
        if not got:
            index_skipped = True
            logger.warning("Index lock not acquired; skip updating %s this time", INDEX_KEY)
        else:
            upsert_files_index(OUTPUT_BUCKET, INDEX_KEY, outputs)
            index_updated = True
    except Exception as e:
        logger.exception("Index update failed")
        errors.append({"index": INDEX_KEY, "error": str(e)})
    finally:
        release_lock(owner)

    return {
        "status": "ok" if not errors else "partial",
        "finishKey": key,
        "session_prefix": session_prefix,
        "input_csv_files": len(csv_keys),
        "ignored_files": ignored,
        "groups": len(groups),
        "output_files": [o["path"] for o in outputs],
        "index_updated": index_updated,
        "index_skipped": index_skipped,
        "errors": errors[:20],
    }
