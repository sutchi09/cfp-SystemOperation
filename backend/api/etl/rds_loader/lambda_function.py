# -*- coding: utf-8 -*-
"""
S3 ETL output CSV -> RDS loader Lambda

Run pattern:
- EventBridge schedule: every hour at xx:05
- Process previous full hour window in configured timezone

Unprocessed management:
- Uses S3 ledger JSON file (auto-created if missing)
- Tracks per-object key + etag + status
"""

import csv
import json
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import boto3
from botocore.exceptions import ClientError

logger = logging.getLogger()
logger.setLevel(os.environ.get("LOG_LEVEL", "INFO"))

s3 = boto3.client("s3")
secretsmanager = boto3.client("secretsmanager")


# ---------------------------------------------------------
# Env
# ---------------------------------------------------------
S3_BUCKET = os.environ["S3_BUCKET"]
S3_PREFIX = os.environ.get("S3_PREFIX", "")  # e.g. test-dev/

LEDGER_BUCKET = os.environ.get("LEDGER_BUCKET", S3_BUCKET)
LEDGER_KEY = os.environ.get("LEDGER_KEY", "__index/rds-loader-ledger.json")

DB_SECRET_ID = os.environ["DB_SECRET_ID"]
DB_HOST = os.environ["DB_HOST"]
DB_PORT = int(os.environ.get("DB_PORT", "3306"))
DB_TABLE = os.environ.get("DB_TABLE", "sensor_history")
DB_CONNECT_TIMEOUT_SEC = int(os.environ.get("DB_CONNECT_TIMEOUT_SEC", "10"))

TIMEZONE_NAME = os.environ.get("TIMEZONE", "Asia/Tokyo")
MAX_FILES_PER_RUN = int(os.environ.get("MAX_FILES_PER_RUN", "200"))


# ---------------------------------------------------------
# Header mapping
# ---------------------------------------------------------
EXACT_MAP = {
    "履歴日時": "history_at",
    "取得日時": "obtained_at",
    "ページ番号": "page_no",
    "レコード番号": "record_no",
    "電圧1(1秒値)": "voltage_1",
    "電圧2(1秒値)": "voltage_2",
    "電圧12(1秒値)": "voltage_12",
    "周波数(1秒値)": "frequency",
}

METRIC_BASE_MAP = {
    "有効電力": "active_power",
    "有効電力量": "active_energy",
    "積算有効電力量": "total_active_energy",
    "遅れ無効電力": "lag_reactive_power",
    "遅れ無効電力量": "lag_reactive_energy",
    "積算遅れ無効電力量": "total_lag_reactive_energy",
    "進み無効電力": "lead_reactive_power",
    "進み無効電力量": "lead_reactive_energy",
    "積算進み無効電力量": "total_lead_reactive_energy",
    "回生電力": "regenerative_power",
    "回生電力量": "regenerative_energy",
    "回生無効電力量": "total_regenerative_energy",
    "積算回生電力量": "total_regenerative_energy",
    "最大有効電力": "max_active_power",
    "最大無効電力": "max_reactive_power",
    "電流": "current",
    "力率": "power_factor",
}

METRIC_KEYS_BY_LEN = sorted(METRIC_BASE_MAP.keys(), key=len, reverse=True)
_DB_SECRET_CACHE: Optional[Dict[str, Any]] = None


def _load_db_secret() -> Dict[str, Any]:
    """
    Secrets Manager から DB 接続情報を取得する。
    想定キー:
      - username
      - password
      - dbname (or database)
    """
    global _DB_SECRET_CACHE
    if _DB_SECRET_CACHE is not None:
        return _DB_SECRET_CACHE

    resp = secretsmanager.get_secret_value(SecretId=DB_SECRET_ID)
    secret_str = resp.get("SecretString")
    if not secret_str:
        raise RuntimeError("DB secret has no SecretString")

    data = json.loads(secret_str)
    if not isinstance(data, dict):
        raise RuntimeError("DB secret must be a JSON object")

    required = ("username", "password")
    missing = [k for k in required if not data.get(k)]
    if missing:
        raise RuntimeError(f"DB secret missing required keys: {','.join(missing)}")

    if not data.get("dbname") and not data.get("database"):
        raise RuntimeError("DB secret missing required key: dbname (or database)")

    _DB_SECRET_CACHE = data
    return data


def _is_yyyymmddhh(v: str) -> bool:
    return bool(re.fullmatch(r"\d{10}", v))


def _parse_input_filename(base_name: str) -> Tuple[str, str, str]:
    """
    命名規則:
      {sensorModel}_{sensorId}_{YYYYMMDDhh}_{YYYYMMDDhh}_{datacycle}.csv
    - sensorModel は必須
    - 2つの YYYYMMDDhh は形式検証のみ（RDSには保存しない）
    - record_cycle は末尾要素をそのまま利用
    """
    if not base_name.lower().endswith(".csv"):
        raise ValueError(f"invalid extension: {base_name}")

    stem = base_name[:-4]
    parts = stem.split("_")
    if len(parts) != 5:
        raise ValueError(f"invalid file name pattern: {base_name}")

    sensor_model, sensor_id, start_hh, end_hh, datacycle = parts
    if not sensor_model:
        raise ValueError(f"sensorModel is required: {base_name}")
    if not sensor_id:
        raise ValueError(f"sensorId is required: {base_name}")
    if not _is_yyyymmddhh(start_hh) or not _is_yyyymmddhh(end_hh):
        raise ValueError(f"invalid YYYYMMDDhh block in file name: {base_name}")
    if not re.fullmatch(r"\d{2}", datacycle or ""):
        raise ValueError(f"invalid datacycle in file name: {base_name}")

    return sensor_model, sensor_id, datacycle


def _jp_header_to_column(h: str) -> Optional[str]:
    if h in EXACT_MAP:
        return EXACT_MAP[h]

    # etl_積算有効電力量X(60秒値)
    m_etl = re.match(r"^etl_積算有効電力量(\d+)\(60秒値\)$", h)
    if m_etl:
        return f"etl_total_active_energy_{m_etl.group(1)}"

    # metrics with channel suffix: e.g. 有効電力1(1秒値)(60秒目値)
    m = re.match(r"^(.+?)(\d+)\((.+)\)$", h)
    if not m:
        return None

    jp_metric = m.group(1)
    ch = m.group(2)
    suffix = m.group(3)

    # Special handling: 回生電力量X(60秒値) should map to total_regenerative_energy_X
    if jp_metric == "回生電力量" and suffix == "60秒値":
        return f"total_regenerative_energy_{ch}"

    base = METRIC_BASE_MAP.get(jp_metric)
    if not base:
        return None

    return f"{base}_{ch}"


def _to_db_value(col: str, raw: str) -> Any:
    t = (raw or "").strip().strip('"')
    if t == "":
        return None

    if col in ("history_at", "obtained_at"):
        # input format: YYYY/MM/DD HH:MM:SS
        return datetime.strptime(t, "%Y/%m/%d %H:%M:%S")

    if col in ("page_no", "record_no"):
        try:
            return int(float(t))
        except ValueError:
            return None

    try:
        return float(t)
    except ValueError:
        return t


def _list_csv_objects(bucket: str, prefix: str) -> List[Dict[str, Any]]:
    objs: List[Dict[str, Any]] = []
    token = None
    while True:
        kwargs = {"Bucket": bucket, "Prefix": prefix, "MaxKeys": 1000}
        if token:
            kwargs["ContinuationToken"] = token
        resp = s3.list_objects_v2(**kwargs)
        for o in resp.get("Contents", []):
            k = o["Key"]
            if not k.lower().endswith(".csv"):
                continue
            objs.append(
                {
                    "Key": k,
                    "ETag": str(o.get("ETag", "")).strip('"'),
                    "LastModified": o.get("LastModified"),
                    "Size": int(o.get("Size", 0)),
                }
            )
        if resp.get("IsTruncated"):
            token = resp.get("NextContinuationToken")
        else:
            break
    return objs


def _get_ledger() -> Dict[str, Any]:
    try:
        resp = s3.get_object(Bucket=LEDGER_BUCKET, Key=LEDGER_KEY)
        body = resp["Body"].read().decode("utf-8", errors="replace")
        data = json.loads(body)
        if not isinstance(data, dict):
            raise ValueError("ledger must be object")
        data.setdefault("version", 1)
        data.setdefault("files", {})
        return data
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "")
        if code in ("NoSuchKey", "404"):
            data = {"version": 1, "updatedAt": _now_iso(), "files": {}}
            _put_ledger(data)
            logger.info("created new ledger: s3://%s/%s", LEDGER_BUCKET, LEDGER_KEY)
            return data
        raise


def _put_ledger(ledger: Dict[str, Any]) -> None:
    ledger["updatedAt"] = _now_iso()
    s3.put_object(
        Bucket=LEDGER_BUCKET,
        Key=LEDGER_KEY,
        Body=json.dumps(ledger, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
        ContentType="application/json",
    )


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _prev_hour_window(now_utc: datetime, tz_name: str) -> Tuple[datetime, datetime, str]:
    from zoneinfo import ZoneInfo

    tz = ZoneInfo(tz_name)
    now_local = now_utc.astimezone(tz)

    end_local = now_local.replace(minute=0, second=0, microsecond=0)
    start_local = end_local - timedelta(hours=1)

    return start_local.astimezone(timezone.utc), end_local.astimezone(timezone.utc), tz_name


def _parse_csv_rows(bucket: str, key: str) -> Tuple[List[str], List[Dict[str, str]]]:
    obj = s3.get_object(Bucket=bucket, Key=key)
    text = obj["Body"].read().decode("utf-8-sig", errors="replace")
    rdr = csv.DictReader(text.splitlines())
    if not rdr.fieldnames:
        raise RuntimeError(f"csv has no header: {key}")
    rows = [r for r in rdr]
    return list(rdr.fieldnames), rows


def _build_insert_rows(
    key: str,
    headers: List[str],
    rows: List[Dict[str, str]],
) -> Tuple[List[str], List[Tuple[Any, ...]]]:
    base_name = key.rsplit("/", 1)[-1]
    sensor_model, sensor_id, datacycle = _parse_input_filename(base_name)

    mapped = []
    for h in headers:
        c = _jp_header_to_column(h)
        mapped.append((h, c))

    # Drop unknown columns safely
    mapped = [(h, c) for h, c in mapped if c]

    cols = ["history_at", "sensor_model", "sensor_id", "record_cycle"]
    cols.extend([c for _, c in mapped if c not in ("history_at",)])

    values: List[Tuple[Any, ...]] = []
    for row in rows:
        row_map: Dict[str, Any] = {
            "sensor_model": sensor_model,
            "sensor_id": sensor_id,
            "record_cycle": datacycle,
        }

        for h, c in mapped:
            row_map[c] = _to_db_value(c, row.get(h, ""))

        if not row_map.get("history_at"):
            # PK必須
            continue

        values.append(tuple(row_map.get(c) for c in cols))

    return cols, values


def _upsert_rds(cols: List[str], values: List[Tuple[Any, ...]]) -> int:
    if not values:
        return 0

    import pymysql  # Lambda Layer / package で同梱する想定

    placeholders = "(" + ",".join(["%s"] * len(cols)) + ")"
    col_sql = ",".join(f"`{c}`" for c in cols)

    update_cols = [c for c in cols if c not in ("history_at", "sensor_model", "sensor_id")]
    update_sql = ",".join([f"`{c}`=VALUES(`{c}`)" for c in update_cols])

    sql = (
        f"INSERT INTO `{DB_TABLE}` ({col_sql}) VALUES {placeholders} "
        f"ON DUPLICATE KEY UPDATE {update_sql}"
    )

    sec = _load_db_secret()
    db_user = sec["username"]
    db_password = sec["password"]
    db_name = sec.get("dbname") or sec.get("database")

    conn = pymysql.connect(
        host=DB_HOST,
        port=DB_PORT,
        user=db_user,
        password=db_password,
        database=db_name,
        connect_timeout=DB_CONNECT_TIMEOUT_SEC,
        autocommit=False,
        charset="utf8mb4",
    )
    try:
        with conn.cursor() as cur:
            cur.executemany(sql, values)
        conn.commit()
        return len(values)
    finally:
        conn.close()


def lambda_handler(event, context):
    # =====================================================
    # [TEST OVERRIDE - BEGIN]
    # 手動テスト用:
    # event.forceNowUtc (ISO8601, 例: 2026-02-13T11:05:00Z) を指定すると
    # その時刻を基準に前1時間窓を処理する。
    #
    # 実運用で無効化したい場合:
    # この BEGIN/END ブロックをコメントアウトする。
    # =====================================================
    forced_now_utc_raw = (event or {}).get("forceNowUtc")
    if forced_now_utc_raw:
        forced_now_utc = str(forced_now_utc_raw).strip().replace("Z", "+00:00")
        now = datetime.fromisoformat(forced_now_utc).astimezone(timezone.utc)
        logger.warning("TEST OVERRIDE enabled: forceNowUtc=%s", forced_now_utc_raw)
    else:
        now = datetime.now(timezone.utc)
    # [TEST OVERRIDE - END]

    start_utc, end_utc, tz_name = _prev_hour_window(now, TIMEZONE_NAME)

    logger.info(
        "start rds ingest: bucket=%s prefix=%s window=[%s,%s) tz=%s",
        S3_BUCKET,
        S3_PREFIX,
        start_utc.isoformat(),
        end_utc.isoformat(),
        tz_name,
    )

    ledger = _get_ledger()
    files_state = ledger.setdefault("files", {})

    all_csv = _list_csv_objects(S3_BUCKET, S3_PREFIX)

    # window filter by LastModified
    candidates = [
        o
        for o in all_csv
        if o.get("LastModified")
        and start_utc <= o["LastModified"].astimezone(timezone.utc) < end_utc
    ]

    # unprocessed or changed (etag changed)
    targets: List[Dict[str, Any]] = []
    for o in sorted(candidates, key=lambda x: x["Key"]):
        st = files_state.get(o["Key"], {})
        if st.get("status") == "DONE" and st.get("etag") == o["ETag"]:
            continue
        targets.append(o)

    targets = targets[:MAX_FILES_PER_RUN]

    inserted_total = 0
    success = 0
    failed = 0
    failures: List[Dict[str, str]] = []

    for o in targets:
        key = o["Key"]
        files_state.setdefault(key, {})
        files_state[key].update(
            {
                "etag": o["ETag"],
                "lastModified": o["LastModified"].astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "status": "PROCESSING",
                "updatedAt": _now_iso(),
                "attemptCount": int(files_state[key].get("attemptCount", 0)) + 1,
            }
        )

        try:
            headers, rows = _parse_csv_rows(S3_BUCKET, key)
            cols, vals = _build_insert_rows(key, headers, rows)
            inserted = _upsert_rds(cols, vals)
            inserted_total += inserted
            success += 1

            files_state[key].update(
                {
                    "status": "DONE",
                    "processedAt": _now_iso(),
                    "rowsInserted": inserted,
                    "error": "",
                }
            )
        except Exception as e:
            failed += 1
            msg = str(e)
            failures.append({"key": key, "error": msg})
            logger.exception("failed to process key=%s", key)
            files_state[key].update(
                {
                    "status": "FAILED",
                    "processedAt": _now_iso(),
                    "error": msg,
                }
            )

    _put_ledger(ledger)

    return {
        "status": "ok" if failed == 0 else "partial",
        "windowStartUtc": start_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "windowEndUtc": end_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "scanned": len(all_csv),
        "candidates": len(candidates),
        "targets": len(targets),
        "successFiles": success,
        "failedFiles": failed,
        "rowsInserted": inserted_total,
        "ledger": f"s3://{LEDGER_BUCKET}/{LEDGER_KEY}",
        "failures": failures[:20],
    }
