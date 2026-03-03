# -*- coding: utf-8 -*-
import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import boto3
from botocore.exceptions import ClientError

ddb = boto3.client("dynamodb")

ORG_CURRENT_TABLE = os.environ.get("ORG_CURRENT_TABLE_NAME", "cfp-ddb-org-current")
STAGE_PREFIX = os.environ.get("STAGE_PREFIX", "").strip("/")

CORS_ORIGIN = os.environ.get("ALLOW_ORIGIN", "*")
CORS_HEADERS = os.environ.get("ALLOW_HEADERS", "authorization,content-type")
CORS_METHODS = os.environ.get("ALLOW_METHODS", "OPTIONS,GET")


class HttpError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _resp(status: int, body: Any = None) -> Dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": "application/json; charset=utf-8",
            "Access-Control-Allow-Origin": CORS_ORIGIN,
            "Access-Control-Allow-Headers": CORS_HEADERS,
            "Access-Control-Allow-Methods": CORS_METHODS,
        },
        "body": "" if body is None else json.dumps(body, ensure_ascii=False),
    }


def _method_path(event: Dict[str, Any]) -> Tuple[str, str]:
    rc = event.get("requestContext") or {}
    http = rc.get("http") or {}
    method = (http.get("method") or event.get("httpMethod") or "").upper()
    path = (
        http.get("path")
        or event.get("rawPath")
        or event.get("resource")
        or rc.get("path")
        or event.get("path")
        or ""
    )
    if STAGE_PREFIX:
        p = f"/{STAGE_PREFIX}"
        if path == p:
            path = "/"
        elif path.startswith(p + "/"):
            path = path[len(p):]
    parts = [x for x in path.split("/") if x]
    if len(parts) >= 2 and parts[0] != "v1" and parts[1] == "v1":
        path = "/" + "/".join(parts[1:])
    path = path.rstrip("/")
    if not path:
        path = "/"
    return method, path


def _query_param(event: Dict[str, Any], key: str) -> Optional[str]:
    qs = event.get("queryStringParameters") or {}
    if not isinstance(qs, dict):
        return None
    v = qs.get(key)
    if isinstance(v, str):
        vv = v.strip()
        return vv if vv else None
    return None


def _parse_bool(v: Optional[str], default: bool) -> bool:
    if v is None:
        return default
    s = v.strip().lower()
    if s in ("1", "true", "t", "yes", "y", "on"):
        return True
    if s in ("0", "false", "f", "no", "n", "off"):
        return False
    raise HttpError(400, "VALIDATION_ERROR", "activeOnly must be boolean")


def _to_plain(item: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, av in item.items():
        if "S" in av:
            out[k] = av["S"]
        elif "N" in av:
            n = av["N"]
            out[k] = int(n) if n.isdigit() else float(n)
        elif "BOOL" in av:
            out[k] = av["BOOL"]
        elif "NULL" in av:
            out[k] = None
        elif "M" in av:
            out[k] = _to_plain(av["M"])
        elif "L" in av:
            out[k] = [_to_plain(x["M"]) if isinstance(x, dict) and "M" in x else x for x in av["L"]]
        else:
            out[k] = av
    return out


def _scan_all(table: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    last_key = None
    while True:
        kwargs: Dict[str, Any] = {"TableName": table, "Limit": 1000}
        if last_key:
            kwargs["ExclusiveStartKey"] = last_key
        r = ddb.scan(**kwargs)
        items.extend(r.get("Items") or [])
        last_key = r.get("LastEvaluatedKey")
        if not last_key:
            break
    return items


def _list_facilities(active_only: bool) -> Dict[str, Any]:
    try:
        rows = [_to_plain(x) for x in _scan_all(ORG_CURRENT_TABLE)]
    except ClientError as e:
        raise HttpError(500, "DDB_ERROR", f"DynamoDB scan failed: {e}")

    now_utc = datetime.now(timezone.utc)
    facilities: List[Dict[str, Any]] = []
    for r in rows:
        if str(r.get("entityType") or "").upper() != "FACILITY":
            continue
        # effective period aware
        s = str(r.get("effectiveStart") or "")
        e = str(r.get("effectiveEnd") or "")
        if s and e:
            try:
                ds = datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)
                de = datetime.fromisoformat(e.replace("Z", "+00:00")).astimezone(timezone.utc)
                if not (ds <= now_utc < de):
                    continue
            except Exception:
                continue
        facilities.append(r)
    if active_only:
        facilities = [r for r in facilities if bool(r.get("isActive", True))]

    # Deduplicate facilityId defensively
    m: Dict[str, Dict[str, Any]] = {}
    for r in facilities:
        fid = str(r.get("facilityId") or "").strip()
        if not fid:
            continue
        prev = m.get(fid)
        if prev is None:
            m[fid] = r
            continue
        # Prefer newest updatedAt if duplicate
        if str(r.get("updatedAt") or "") > str(prev.get("updatedAt") or ""):
            m[fid] = r

    items = [
        {
            "facilityId": fid,
            "facilityName": str(v.get("facilityName") or fid),
            "schemaVersion": int(v.get("schemaVersion") or 1),
            "updatedAt": str(v.get("updatedAt") or ""),
        }
        for fid, v in m.items()
    ]
    items.sort(key=lambda x: x["facilityId"])
    return {"items": items, "count": len(items)}


def lambda_handler(event, context):
    method, path = _method_path(event)

    if method == "OPTIONS":
        return _resp(204, None)

    try:
        if method != "GET":
            return _resp(
                405,
                {"error": {"code": "METHOD_NOT_ALLOWED", "message": "GET only"}},
            )

        if not path.endswith("/v1/facilities"):
            return _resp(
                404,
                {"error": {"code": "NOT_FOUND", "message": f"not found: {method} {path}"}},
            )

        active_only = _parse_bool(_query_param(event, "activeOnly"), True)
        return _resp(200, _list_facilities(active_only))
    except HttpError as he:
        return _resp(he.status, {"error": {"code": he.code, "message": he.message}})
    except Exception as e:
        return _resp(500, {"error": {"code": "INTERNAL_ERROR", "message": str(e)}})
