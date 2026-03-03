import io
import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List

import boto3

s3 = boto3.client("s3")

ARCHIVE_BUCKET = os.environ.get("ARCHIVE_BUCKET", "")
ARCHIVE_PREFIX = os.environ.get("ARCHIVE_PREFIX", "history/release-items")


def _now_parts() -> Dict[str, str]:
    now = datetime.now(timezone.utc)
    return {
        "yyyy": f"{now.year:04d}",
        "mm": f"{now.month:02d}",
        "dd": f"{now.day:02d}",
        "iso": now.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    }


def _parse_records(event: Dict[str, Any]) -> List[Dict[str, Any]]:
    # SQS event を想定
    records = event.get("Records") or []
    out: List[Dict[str, Any]] = []
    for r in records:
        body = r.get("body") or "{}"
        try:
            out.append(json.loads(body))
        except Exception:
            continue
    return out


def _to_parquet_bytes(items: List[Dict[str, Any]]) -> bytes:
    # Lambda Layer で pyarrow を提供する前提
    import pyarrow as pa  # type: ignore
    import pyarrow.parquet as pq  # type: ignore

    table = pa.Table.from_pylist(items)
    buf = io.BytesIO()
    pq.write_table(table, buf, compression="snappy")
    return buf.getvalue()


def lambda_handler(event, context):
    if not ARCHIVE_BUCKET:
        return {"statusCode": 500, "body": json.dumps({"message": "ARCHIVE_BUCKET is required"})}

    items = _parse_records(event)
    if not items:
        return {"statusCode": 200, "body": json.dumps({"message": "no records"})}

    parts = _now_parts()
    key = (
        f"{ARCHIVE_PREFIX.rstrip('/')}/"
        f"year={parts['yyyy']}/month={parts['mm']}/day={parts['dd']}/"
        f"release-items-{parts['iso'].replace(':', '').replace('-', '')}.parquet"
    )

    payload = _to_parquet_bytes(items)
    s3.put_object(
        Bucket=ARCHIVE_BUCKET,
        Key=key,
        Body=payload,
        ContentType="application/octet-stream",
    )

    return {
        "statusCode": 200,
        "body": json.dumps({"message": "archived", "key": key, "count": len(items)}),
    }

