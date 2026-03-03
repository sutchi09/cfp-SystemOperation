# -*- coding: utf-8 -*-
import base64
import csv
import hashlib
import hmac
import io
import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import boto3
from botocore.exceptions import ClientError

ddb = boto3.client("dynamodb")

ORG_CURRENT_TABLE = os.environ.get("ORG_CURRENT_TABLE_NAME", "cfp-ddb-org-current")
STAGE_PREFIX = os.environ.get("STAGE_PREFIX", "").strip("/")
ALLOW_ORIGIN = os.environ.get("ALLOW_ORIGIN", "*")
ALLOW_HEADERS = os.environ.get("ALLOW_HEADERS", "authorization,content-type")
ALLOW_METHODS = os.environ.get("ALLOW_METHODS", "OPTIONS,GET,POST,PUT,DELETE")
SCHEMA_VERSION = int(os.environ.get("SCHEMA_VERSION", "1"))
PREVIEW_TOKEN_SECRET = os.environ.get("PREVIEW_TOKEN_SECRET", "org-preview-token-secret")
PREVIEW_TOKEN_TTL_SEC = int(os.environ.get("PREVIEW_TOKEN_TTL_SEC", "900"))
PREVIEW_MAX_ROWS = int(os.environ.get("PREVIEW_MAX_ROWS", "1000"))

ENTITY_TYPES = {"FACILITY", "FLOOR", "LINE"}
CSV_HEADERS = [
    "entityType",
    "facilityId",
    "facilityName",
    "floorId",
    "floorName",
    "lineId",
    "lineName",
    "effectiveStart",
    "effectiveEnd",
    "isActive",
    "sortOrder",
    "remark",
]


class HttpError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _iso_now() -> str:
    return _now_utc().replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _resp(status: int, data: Any = None, err: Optional[Dict[str, str]] = None, request_id: str = "") -> Dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": "application/json; charset=utf-8",
            "Access-Control-Allow-Origin": ALLOW_ORIGIN,
            "Access-Control-Allow-Headers": ALLOW_HEADERS,
            "Access-Control-Allow-Methods": ALLOW_METHODS,
            "Cache-Control": "no-store",
        },
        "body": json.dumps(
            {
                "requestId": request_id,
                "data": data if err is None else None,
                "error": err,
            },
            ensure_ascii=False,
        ),
    }


def _bad(code: str, message: str, request_id: str) -> Dict[str, Any]:
    return _resp(400, err={"code": code, "message": message}, request_id=request_id)


def _normalize_path(path: str) -> str:
    if not path:
        return "/"
    if STAGE_PREFIX:
        p = f"/{STAGE_PREFIX}"
        if path == p:
            return "/"
        if path.startswith(p + "/"):
            path = path[len(p):]
    parts = [x for x in path.split("/") if x]
    if len(parts) >= 2 and parts[0] not in ("v1",):
        # /prod/v1/... -> /v1/...
        if parts[1] == "v1":
            path = "/" + "/".join(parts[1:])

    # normalize trailing slash (e.g. /v1/orgs/masters/)
    path = path.rstrip("/")
    return path if path else "/"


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
    return method, _normalize_path(path)


def _request_id(event: Dict[str, Any], context: Any) -> str:
    rc = event.get("requestContext") or {}
    return str(rc.get("requestId") or getattr(context, "aws_request_id", ""))


def _actor(event: Dict[str, Any]) -> str:
    rc = event.get("requestContext") or {}
    auth = rc.get("authorizer") or {}
    claims = auth.get("claims") or auth.get("jwt", {}).get("claims") or {}
    return str(
        claims.get("cognito:username")
        or claims.get("username")
        or claims.get("sub")
        or "unknown"
    )


def _parse_body(event: Dict[str, Any]) -> Dict[str, Any]:
    body = event.get("body")
    if body is None:
        return {}
    if event.get("isBase64Encoded"):
        body = base64.b64decode(body).decode("utf-8", errors="replace")
    if isinstance(body, dict):
        return body
    if not isinstance(body, str):
        raise HttpError(400, "VALIDATION_ERROR", "body must be json object")
    t = body.strip()
    if not t:
        return {}
    try:
        d = json.loads(t)
    except json.JSONDecodeError:
        raise HttpError(400, "VALIDATION_ERROR", "invalid JSON body")
    if not isinstance(d, dict):
        raise HttpError(400, "VALIDATION_ERROR", "body must be object")
    return d


def _q(event: Dict[str, Any], key: str, default: Optional[str] = None) -> Optional[str]:
    qs = event.get("queryStringParameters") or {}
    v = qs.get(key)
    if v in ("", None):
        return default
    return str(v)


def _parse_iso(s: str, field: str) -> datetime:
    try:
        t = str(s).replace("Z", "+00:00")
        d = datetime.fromisoformat(t)
        if d.tzinfo is None:
            raise ValueError("missing timezone")
        return d.astimezone(timezone.utc)
    except Exception:
        raise HttpError(400, "VALIDATION_ERROR", f"invalid {field}: must be ISO8601 UTC")


def _to_iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _entity_id(entity_type: str, body: Dict[str, Any]) -> str:
    if entity_type == "FACILITY":
        fid = str(body.get("facilityId") or "")
        if not fid:
            raise HttpError(400, "VALIDATION_ERROR", "facilityId is required")
        return fid
    if entity_type == "FLOOR":
        floor_id = str(body.get("floorId") or "")
        if not floor_id:
            raise HttpError(400, "VALIDATION_ERROR", "floorId is required for FLOOR")
        return floor_id
    if entity_type == "LINE":
        floor_id = str(body.get("floorId") or "")
        line_id = str(body.get("lineId") or "")
        if not floor_id or not line_id:
            raise HttpError(400, "VALIDATION_ERROR", "floorId and lineId are required for LINE")
        return f"{floor_id}#{line_id}"
    raise HttpError(400, "VALIDATION_ERROR", "invalid entityType")


def _build_sk(entity_type: str, entity_id: str, effective_start: str) -> str:
    return f"{entity_type}#{entity_id}#{effective_start}"


def _av_s(v: str) -> Dict[str, str]:
    return {"S": str(v)}


def _av_n(v: int) -> Dict[str, str]:
    return {"N": str(int(v))}


def _av_bool(v: bool) -> Dict[str, bool]:
    return {"BOOL": bool(v)}


def _to_plain(item: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, av in item.items():
        if "S" in av:
            out[k] = av["S"]
        elif "N" in av:
            n = av["N"]
            out[k] = int(n) if n.lstrip("-").isdigit() else float(n)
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


def _query_facility_items(facility_id: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    token = None
    while True:
        kwargs: Dict[str, Any] = {
            "TableName": ORG_CURRENT_TABLE,
            "KeyConditionExpression": "facilityId = :pk",
            "ExpressionAttributeValues": {":pk": _av_s(facility_id)},
        }
        if token:
            kwargs["ExclusiveStartKey"] = token
        r = ddb.query(**kwargs)
        items.extend(r.get("Items") or [])
        token = r.get("LastEvaluatedKey")
        if not token:
            break
    return [_to_plain(x) for x in items]


def _scan_all_items() -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    token = None
    while True:
        kwargs: Dict[str, Any] = {"TableName": ORG_CURRENT_TABLE}
        if token:
            kwargs["ExclusiveStartKey"] = token
        r = ddb.scan(**kwargs)
        items.extend(r.get("Items") or [])
        token = r.get("LastEvaluatedKey")
        if not token:
            break
    return [_to_plain(x) for x in items]


def _validate_upsert_body(body: Dict[str, Any]) -> Dict[str, Any]:
    entity_type = str(body.get("entityType") or "").upper()
    if entity_type not in ENTITY_TYPES:
        raise HttpError(400, "VALIDATION_ERROR", "entityType must be FACILITY/FLOOR/LINE")
    facility_id = str(body.get("facilityId") or "")
    if not facility_id:
        raise HttpError(400, "VALIDATION_ERROR", "facilityId is required")

    start_dt = _parse_iso(str(body.get("effectiveStart") or ""), "effectiveStart")
    end_dt = _parse_iso(str(body.get("effectiveEnd") or ""), "effectiveEnd")
    if not start_dt < end_dt:
        raise HttpError(400, "VALIDATION_ERROR", "effectiveStart must be earlier than effectiveEnd")

    entity_id = _entity_id(entity_type, body)

    if entity_type == "FACILITY" and not str(body.get("facilityName") or ""):
        raise HttpError(400, "VALIDATION_ERROR", "facilityName is required for FACILITY")
    if entity_type == "FLOOR":
        if not str(body.get("floorName") or ""):
            raise HttpError(400, "VALIDATION_ERROR", "floorName is required for FLOOR")
    if entity_type == "LINE":
        if not str(body.get("lineName") or ""):
            raise HttpError(400, "VALIDATION_ERROR", "lineName is required for LINE")

    sort_order = body.get("sortOrder", 0)
    try:
        sort_order_int = int(sort_order)
    except Exception:
        raise HttpError(400, "VALIDATION_ERROR", "sortOrder must be integer")

    is_active_raw = body.get("isActive", True)
    if isinstance(is_active_raw, bool):
        is_active = is_active_raw
    else:
        s = str(is_active_raw).strip().lower()
        if s not in ("true", "false"):
            raise HttpError(400, "VALIDATION_ERROR", "isActive must be true/false")
        is_active = s == "true"

    normalized = {
        "entityType": entity_type,
        "entityId": entity_id,
        "facilityId": facility_id,
        "facilityName": str(body.get("facilityName") or ""),
        "floorId": str(body.get("floorId") or ""),
        "floorName": str(body.get("floorName") or ""),
        "lineId": str(body.get("lineId") or ""),
        "lineName": str(body.get("lineName") or ""),
        "effectiveStart": _to_iso_z(start_dt),
        "effectiveEnd": _to_iso_z(end_dt),
        "isActive": is_active,
        "sortOrder": sort_order_int,
        "remark": str(body.get("remark") or ""),
    }
    return normalized


def _build_ddb_item(n: Dict[str, Any], actor: str, now_iso: str, created_at: Optional[str], version: int) -> Dict[str, Any]:
    sk = _build_sk(n["entityType"], n["entityId"], n["effectiveStart"])
    item: Dict[str, Any] = {
        "facilityId": _av_s(n["facilityId"]),
        "entityKey": _av_s(sk),
        "entityType": _av_s(n["entityType"]),
        "entityId": _av_s(n["entityId"]),
        "effectiveStart": _av_s(n["effectiveStart"]),
        "effectiveEnd": _av_s(n["effectiveEnd"]),
        "isActive": _av_bool(n["isActive"]),
        "sortOrder": _av_n(n["sortOrder"]),
        "remark": _av_s(n["remark"]),
        "version": _av_n(version),
        "schemaVersion": _av_n(SCHEMA_VERSION),
        "createdAt": _av_s(created_at or now_iso),
        "createdBy": _av_s(actor),
        "updatedAt": _av_s(now_iso),
        "updatedBy": _av_s(actor),
        "source": _av_s("web"),
    }
    if n.get("releaseId"):
        item["releaseId"] = _av_s(str(n["releaseId"]))
    if n["entityType"] == "FACILITY":
        item["facilityName"] = _av_s(n["facilityName"])
    elif n["entityType"] == "FLOOR":
        item["floorId"] = _av_s(n["floorId"])
        item["floorName"] = _av_s(n["floorName"])
    elif n["entityType"] == "LINE":
        item["floorId"] = _av_s(n["floorId"])
        item["lineId"] = _av_s(n["lineId"])
        item["lineName"] = _av_s(n["lineName"])
    return item


def _period_overlap(a_start: str, a_end: str, b_start: str, b_end: str) -> bool:
    a1, a2 = _parse_iso(a_start, "a_start"), _parse_iso(a_end, "a_end")
    b1, b2 = _parse_iso(b_start, "b_start"), _parse_iso(b_end, "b_end")
    return a1 < b2 and b1 < a2


def _ensure_no_overlap(n: Dict[str, Any], exclude_sk: Optional[str] = None) -> None:
    same_facility = _query_facility_items(n["facilityId"])
    same_entity = [x for x in same_facility if x.get("entityType") == n["entityType"] and x.get("entityId") == n["entityId"]]
    for x in same_entity:
        x_sk = str(x.get("entityKey") or "")
        if exclude_sk and x_sk == exclude_sk:
            continue
        if _period_overlap(
            n["effectiveStart"],
            n["effectiveEnd"],
            str(x.get("effectiveStart") or ""),
            str(x.get("effectiveEnd") or ""),
        ):
            raise HttpError(409, "CONFLICT", "effective period overlap detected")


def _get_item(facility_id: str, sk: str) -> Optional[Dict[str, Any]]:
    r = ddb.get_item(
        TableName=ORG_CURRENT_TABLE,
        Key={"facilityId": _av_s(facility_id), "entityKey": _av_s(sk)},
        ConsistentRead=True,
    )
    it = r.get("Item")
    return _to_plain(it) if it else None


def _list_orgs(event: Dict[str, Any], request_id: str, release_id: Optional[str] = None) -> Dict[str, Any]:
    as_of_raw = _q(event, "asOf", _iso_now())
    as_of = _parse_iso(str(as_of_raw), "asOf")
    include_inactive = str(_q(event, "includeInactive", "false")).lower() == "true"
    facility_id = _q(event, "facilityId")
    items = _query_facility_items(facility_id) if facility_id else _scan_all_items()

    def alive(x: Dict[str, Any]) -> bool:
        # Backward compatibility:
        # existing org-current rows without effectiveStart/effectiveEnd may exist.
        # Skip malformed rows instead of failing the entire response.
        try:
            s_raw = str(x.get("effectiveStart") or "")
            e_raw = str(x.get("effectiveEnd") or "")
            if not s_raw or not e_raw:
                return False
            s = _parse_iso(s_raw, "effectiveStart")
            e = _parse_iso(e_raw, "effectiveEnd")
            in_window = s <= as_of < e
            active_ok = bool(x.get("isActive", True)) or include_inactive
            return in_window and active_ok
        except Exception:
            return False

    filtered = [x for x in items if alive(x)]
    if release_id:
        filtered = [x for x in filtered if str(x.get("releaseId") or "") == release_id]
    facilities = [x for x in filtered if x.get("entityType") == "FACILITY"]
    floors = [x for x in filtered if x.get("entityType") == "FLOOR"]
    lines = [x for x in filtered if x.get("entityType") == "LINE"]

    facilities.sort(key=lambda x: (x.get("sortOrder", 0), x.get("facilityId", "")))
    floors.sort(key=lambda x: (x.get("facilityId", ""), x.get("sortOrder", 0), x.get("floorId", "")))
    lines.sort(key=lambda x: (x.get("facilityId", ""), x.get("floorId", ""), x.get("sortOrder", 0), x.get("lineId", "")))

    return _resp(
        200,
        data={
            "facilities": facilities,
            "floors": floors,
            "lines": lines,
            "nextToken": None,
        },
        request_id=request_id,
    )


def _create_org(body: Dict[str, Any], actor: str, request_id: str, release_id: Optional[str] = None) -> Dict[str, Any]:
    n = _validate_upsert_body(body)
    if release_id:
        n["releaseId"] = release_id
    elif body.get("releaseId"):
        n["releaseId"] = str(body.get("releaseId"))
    sk = _build_sk(n["entityType"], n["entityId"], n["effectiveStart"])
    if _get_item(n["facilityId"], sk):
        raise HttpError(409, "CONFLICT", "item already exists")
    _ensure_no_overlap(n)

    now_iso = _iso_now()
    item = _build_ddb_item(n, actor, now_iso, created_at=None, version=1)
    ddb.put_item(
        TableName=ORG_CURRENT_TABLE,
        Item=item,
        ConditionExpression="attribute_not_exists(entityKey)",
    )
    return _resp(200, data={"affectedCount": 1, "message": "created"}, request_id=request_id)


def _update_org(body: Dict[str, Any], actor: str, request_id: str, release_id: Optional[str] = None) -> Dict[str, Any]:
    n = _validate_upsert_body(body)
    if release_id:
        n["releaseId"] = release_id
    elif body.get("releaseId"):
        n["releaseId"] = str(body.get("releaseId"))
    sk = _build_sk(n["entityType"], n["entityId"], n["effectiveStart"])
    old = _get_item(n["facilityId"], sk)
    if not old:
        raise HttpError(404, "NOT_FOUND", "target item not found")
    _ensure_no_overlap(n, exclude_sk=sk)

    now_iso = _iso_now()
    old_ver = int(old.get("version") or 1)
    created_at = str(old.get("createdAt") or now_iso)
    item = _build_ddb_item(n, actor, now_iso, created_at=created_at, version=old_ver + 1)
    # createdBy is preserved if present
    if old.get("createdBy"):
        item["createdBy"] = _av_s(str(old["createdBy"]))
    ddb.put_item(TableName=ORG_CURRENT_TABLE, Item=item)
    return _resp(200, data={"affectedCount": 1, "message": "updated"}, request_id=request_id)


def _logical_delete_item(facility_id: str, sk: str, actor: str, now_iso: str) -> bool:
    old = _get_item(facility_id, sk)
    if not old:
        return False
    ddb.update_item(
        TableName=ORG_CURRENT_TABLE,
        Key={"facilityId": _av_s(facility_id), "entityKey": _av_s(sk)},
        UpdateExpression="SET isActive = :f, deletedAt = :dt, deletedBy = :db, updatedAt = :ua, updatedBy = :ub, #v = :v",
        ExpressionAttributeNames={"#v": "version"},
        ExpressionAttributeValues={
            ":f": _av_bool(False),
            ":dt": _av_s(now_iso),
            ":db": _av_s(actor),
            ":ua": _av_s(now_iso),
            ":ub": _av_s(actor),
            ":v": _av_n(int(old.get("version") or 1) + 1),
        },
    )
    return True


def _delete_org(body: Dict[str, Any], actor: str, request_id: str, release_id: Optional[str] = None) -> Dict[str, Any]:
    targets = body.get("targets")
    if not isinstance(targets, list) or not targets:
        raise HttpError(400, "VALIDATION_ERROR", "targets is required")
    now_iso = _iso_now()
    affected = 0

    for t in targets:
        if not isinstance(t, dict):
            raise HttpError(400, "VALIDATION_ERROR", "each target must be object")
        entity_type = str(t.get("entityType") or "").upper()
        if entity_type not in ENTITY_TYPES:
            raise HttpError(400, "VALIDATION_ERROR", "invalid target entityType")
        facility_id = str(t.get("facilityId") or "")
        if not facility_id:
            raise HttpError(400, "VALIDATION_ERROR", "facilityId is required in target")
        effective_start = _to_iso_z(_parse_iso(str(t.get("effectiveStart") or ""), "effectiveStart"))

        entity_id = _entity_id(entity_type, t)
        sk = _build_sk(entity_type, entity_id, effective_start)
        if release_id:
            existing = _get_item(facility_id, sk)
            if existing and str(existing.get("releaseId") or "") != release_id:
                continue
        if _logical_delete_item(facility_id, sk, actor, now_iso):
            affected += 1

        # cascade logical delete
        facility_items = _query_facility_items(facility_id)
        if entity_type == "FACILITY":
            for x in facility_items:
                if x.get("effectiveStart") != effective_start:
                    continue
                if release_id and str(x.get("releaseId") or "") != release_id:
                    continue
                if x.get("entityType") in ("FLOOR", "LINE"):
                    if _logical_delete_item(facility_id, str(x.get("entityKey")), actor, now_iso):
                        affected += 1
        elif entity_type == "FLOOR":
            floor_id = str(t.get("floorId") or "")
            for x in facility_items:
                if x.get("entityType") != "LINE" or x.get("effectiveStart") != effective_start:
                    continue
                if release_id and str(x.get("releaseId") or "") != release_id:
                    continue
                if str(x.get("floorId") or "") == floor_id:
                    if _logical_delete_item(facility_id, str(x.get("entityKey")), actor, now_iso):
                        affected += 1

    return _resp(200, data={"affectedCount": affected, "message": "deleted(logical)"}, request_id=request_id)


def _parse_csv_rows(csv_text: str) -> List[Dict[str, Any]]:
    f = io.StringIO(csv_text)
    reader = csv.DictReader(f)
    if reader.fieldnames != CSV_HEADERS:
        raise HttpError(400, "VALIDATION_ERROR", f"CSV header must be exactly: {','.join(CSV_HEADERS)}")
    rows: List[Dict[str, Any]] = []
    for i, r in enumerate(reader, start=2):
        d = {k: (r.get(k) or "").strip() for k in CSV_HEADERS}
        d["_rowNo"] = i
        rows.append(d)
    if len(rows) > PREVIEW_MAX_ROWS:
        raise HttpError(400, "VALIDATION_ERROR", f"CSV rows exceeded limit: {PREVIEW_MAX_ROWS}")
    return rows


def _normalize_csv_row(r: Dict[str, Any]) -> Dict[str, Any]:
    body: Dict[str, Any] = {
        "entityType": r["entityType"],
        "facilityId": r["facilityId"],
        "facilityName": r["facilityName"],
        "floorId": r["floorId"],
        "floorName": r["floorName"],
        "lineId": r["lineId"],
        "lineName": r["lineName"],
        "effectiveStart": r["effectiveStart"],
        "effectiveEnd": r["effectiveEnd"],
        "isActive": (r["isActive"] or "true"),
        "sortOrder": (r["sortOrder"] or "0"),
        "remark": r["remark"],
    }
    return _validate_upsert_body(body)


def _essential_fields(n: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "entityType": n.get("entityType", ""),
        "entityId": n.get("entityId", ""),
        "facilityId": n.get("facilityId", ""),
        "facilityName": n.get("facilityName", ""),
        "floorId": n.get("floorId", ""),
        "floorName": n.get("floorName", ""),
        "lineId": n.get("lineId", ""),
        "lineName": n.get("lineName", ""),
        "effectiveStart": n.get("effectiveStart", ""),
        "effectiveEnd": n.get("effectiveEnd", ""),
        "isActive": bool(n.get("isActive", True)),
        "sortOrder": int(n.get("sortOrder", 0)),
        "remark": n.get("remark", ""),
    }


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("utf-8").rstrip("=")


def _b64url_decode(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _make_preview_token(rows: List[Dict[str, Any]]) -> str:
    payload = {
        "exp": int((_now_utc() + timedelta(seconds=PREVIEW_TOKEN_TTL_SEC)).timestamp()),
        "rows": rows,
    }
    payload_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    sig = hmac.new(PREVIEW_TOKEN_SECRET.encode("utf-8"), payload_bytes, hashlib.sha256).digest()
    return f"{_b64url(payload_bytes)}.{_b64url(sig)}"


def _read_preview_token(token: str) -> List[Dict[str, Any]]:
    try:
        p, s = token.split(".", 1)
        pb = _b64url_decode(p)
        sig = _b64url_decode(s)
    except Exception:
        raise HttpError(400, "VALIDATION_ERROR", "invalid previewToken format")
    expected = hmac.new(PREVIEW_TOKEN_SECRET.encode("utf-8"), pb, hashlib.sha256).digest()
    if not hmac.compare_digest(sig, expected):
        raise HttpError(400, "VALIDATION_ERROR", "invalid previewToken signature")
    payload = json.loads(pb.decode("utf-8"))
    if int(payload.get("exp") or 0) < int(_now_utc().timestamp()):
        raise HttpError(400, "VALIDATION_ERROR", "previewToken expired")
    rows = payload.get("rows")
    if not isinstance(rows, list):
        raise HttpError(400, "VALIDATION_ERROR", "invalid previewToken rows")
    return rows


def _csv_preview(body: Dict[str, Any], request_id: str, release_id: Optional[str] = None) -> Dict[str, Any]:
    csv_text = body.get("csvText")
    if not isinstance(csv_text, str) or not csv_text.strip():
        raise HttpError(400, "VALIDATION_ERROR", "csvText is required")
    rows = _parse_csv_rows(csv_text)

    to_create: List[Dict[str, Any]] = []
    to_update: List[Dict[str, Any]] = []
    unchanged: List[Dict[str, Any]] = []
    invalid: List[Dict[str, Any]] = []
    apply_rows: List[Dict[str, Any]] = []

    for r in rows:
        row_no = int(r["_rowNo"])
        try:
            n = _normalize_csv_row(r)
            if release_id:
                n["releaseId"] = release_id
            elif body.get("releaseId"):
                n["releaseId"] = str(body.get("releaseId"))
            sk = _build_sk(n["entityType"], n["entityId"], n["effectiveStart"])
            old = _get_item(n["facilityId"], sk)
            if old is None:
                to_create.append({"rowNo": row_no, "key": sk, **_essential_fields(n), "reason": "new"})
                apply_rows.append(n)
            else:
                if release_id and str(old.get("releaseId") or "") != release_id:
                    old_ess = {}
                else:
                    old_ess = _essential_fields(old)
                new_ess = _essential_fields(n)
                if old_ess == new_ess:
                    unchanged.append({"rowNo": row_no, "key": sk, **new_ess, "reason": "no changes"})
                else:
                    to_update.append({"rowNo": row_no, "key": sk, **new_ess, "reason": "update existing"})
                    apply_rows.append(n)
        except HttpError as e:
            invalid.append({"rowNo": row_no, "reason": e.message})
        except Exception as e:
            invalid.append({"rowNo": row_no, "reason": str(e)})

    preview_token = _make_preview_token(apply_rows)
    return _resp(
        200,
        data={
            "previewToken": preview_token,
            "toCreate": to_create,
            "toUpdate": to_update,
            "unchanged": unchanged,
            "invalid": invalid,
        },
        request_id=request_id,
    )


def _csv_apply(body: Dict[str, Any], actor: str, request_id: str, release_id: Optional[str] = None) -> Dict[str, Any]:
    token = str(body.get("previewToken") or "")
    if not token:
        raise HttpError(400, "VALIDATION_ERROR", "previewToken is required")
    rows = _read_preview_token(token)
    now_iso = _iso_now()
    affected = 0
    for n in rows:
        if release_id:
            n["releaseId"] = release_id
        sk = _build_sk(n["entityType"], n["entityId"], n["effectiveStart"])
        old = _get_item(n["facilityId"], sk)
        if release_id and old and str(old.get("releaseId") or "") != release_id:
            old = None
        if old:
            ver = int(old.get("version") or 1) + 1
            created_at = str(old.get("createdAt") or now_iso)
            item = _build_ddb_item(n, actor, now_iso, created_at=created_at, version=ver)
            if old.get("createdBy"):
                item["createdBy"] = _av_s(str(old["createdBy"]))
        else:
            _ensure_no_overlap(n)
            item = _build_ddb_item(n, actor, now_iso, created_at=None, version=1)
        ddb.put_item(TableName=ORG_CURRENT_TABLE, Item=item)
        affected += 1
    return _resp(200, data={"affectedCount": affected, "message": "applied"}, request_id=request_id)


def lambda_handler(event: Dict[str, Any], context: Any) -> Dict[str, Any]:
    method, path = _method_path(event)
    request_id = _request_id(event, context)
    actor = _actor(event)
    try:
        if method == "OPTIONS":
            return _resp(200, data={"ok": True}, request_id=request_id)

        release_route = None
        release_id = None
        parts = [p for p in path.split("/") if p]
        # /v1/releases/{releaseId}/org-masters[/csv/preview|apply]
        if len(parts) >= 4 and parts[0] == "v1" and parts[1] == "releases" and parts[3] == "org-masters":
            release_route = "base"
            release_id = parts[2]
            if len(parts) == 6 and parts[4] == "csv" and parts[5] in ("preview", "apply"):
                release_route = parts[5]

        if path == "/v1/orgs/masters" or release_route == "base":
            if method == "GET":
                return _list_orgs(event, request_id, release_id=release_id)
            body = _parse_body(event)
            if method == "POST":
                return _create_org(body, actor, request_id, release_id=release_id)
            if method == "PUT":
                return _update_org(body, actor, request_id, release_id=release_id)
            if method == "DELETE":
                return _delete_org(body, actor, request_id, release_id=release_id)
            return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)

        if path == "/v1/orgs/masters/csv/preview" or release_route == "preview":
            if method != "POST":
                return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)
            body = _parse_body(event)
            return _csv_preview(body, request_id, release_id=release_id)

        if path == "/v1/orgs/masters/csv/apply" or release_route == "apply":
            if method != "POST":
                return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)
            body = _parse_body(event)
            return _csv_apply(body, actor, request_id, release_id=release_id)

        return _resp(404, err={"code": "NOT_FOUND", "message": "not found"}, request_id=request_id)

    except HttpError as e:
        return _resp(e.status, err={"code": e.code, "message": e.message}, request_id=request_id)
    except ClientError as e:
        return _resp(500, err={"code": "DDB_ERROR", "message": str(e)}, request_id=request_id)
    except Exception as e:
        return _resp(500, err={"code": "INTERNAL_ERROR", "message": str(e)}, request_id=request_id)
