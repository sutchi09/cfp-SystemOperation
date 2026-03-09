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

SENSOR_CURRENT_TABLE = os.environ.get("SENSOR_CURRENT_TABLE_NAME", "cfp-ddb-sensor-setting-current")
ORG_CURRENT_TABLE = os.environ.get("ORG_CURRENT_TABLE_NAME", "cfp-ddb-org-current")
ORG_EQUIPMENT_CURRENT_TABLE = os.environ.get("ORG_EQUIPMENT_CURRENT_TABLE_NAME", "cfp-ddb-org-equipment-current")
STAGE_PREFIX = os.environ.get("STAGE_PREFIX", "").strip("/")
ALLOW_ORIGIN = os.environ.get("ALLOW_ORIGIN", "*")
ALLOW_HEADERS = os.environ.get("ALLOW_HEADERS", "authorization,content-type")
ALLOW_METHODS = os.environ.get("ALLOW_METHODS", "OPTIONS,GET,POST,PUT,DELETE")
SCHEMA_VERSION = int(os.environ.get("SCHEMA_VERSION", "1"))
PREVIEW_TOKEN_SECRET = os.environ.get("PREVIEW_TOKEN_SECRET", "sensor-preview-token-secret")
PREVIEW_TOKEN_TTL_SEC = int(os.environ.get("PREVIEW_TOKEN_TTL_SEC", "900"))
PREVIEW_MAX_ROWS = int(os.environ.get("PREVIEW_MAX_ROWS", "1000"))

CSV_HEADERS = [
    "facilitySensorId", "facilityId", "facilityName", "areaId", "areaName", "lineId", "lineName", "sensorId", "modelId", "measurementMode", "frequency",
    "circuitA_installationName", "circuitA_target", "circuitA_phaseSelectEnabled", "circuitA_powerPhase", "circuitA_powerFactor", "circuitA_ctConnection",
    "circuitB_installationName", "circuitB_target", "circuitB_phaseSelectEnabled", "circuitB_powerPhase", "circuitB_powerFactor", "circuitB_ctConnection",
    "circuitC_installationName", "circuitC_target", "circuitC_phaseSelectEnabled", "circuitC_powerPhase", "circuitC_powerFactor", "circuitC_ctConnection",
    "circuitD_installationName", "circuitD_target", "circuitD_phaseSelectEnabled", "circuitD_powerPhase", "circuitD_powerFactor", "circuitD_ctConnection",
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
        "body": json.dumps({"requestId": request_id, "data": data if err is None else None, "error": err}, ensure_ascii=False),
    }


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
    known_roots = {"v1", "sensors", "auth", "downloads", "files", "file", "orgs", "releases"}
    if len(parts) >= 2 and parts[0] not in known_roots and parts[1] in known_roots:
        # REST API stage prefix (/prod/...) が含まれている場合を吸収
        path = "/" + "/".join(parts[1:])
    elif len(parts) >= 2 and parts[0] != "v1" and parts[1] == "v1":
        path = "/" + "/".join(parts[1:])
    path = path.rstrip("/")
    return path if path else "/"


def _method_path(event: Dict[str, Any]) -> Tuple[str, str]:
    rc = event.get("requestContext") or {}
    http = rc.get("http") or {}
    method = (http.get("method") or event.get("httpMethod") or "").upper()
    path = http.get("path") or event.get("rawPath") or event.get("resource") or rc.get("path") or event.get("path") or ""
    return method, _normalize_path(path)


def _request_id(event: Dict[str, Any], context: Any) -> str:
    rc = event.get("requestContext") or {}
    return str(rc.get("requestId") or getattr(context, "aws_request_id", ""))


def _actor(event: Dict[str, Any]) -> str:
    rc = event.get("requestContext") or {}
    auth = rc.get("authorizer") or {}
    claims = auth.get("claims") or auth.get("jwt", {}).get("claims") or {}
    return str(claims.get("cognito:username") or claims.get("username") or claims.get("sub") or "unknown")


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


def _bool_any(v: Any, default: bool = True) -> bool:
    if isinstance(v, bool):
        return v
    if v is None:
        return default
    s = str(v).strip().lower()
    if s in ("true", "1", "yes", "y"):
        return True
    if s in ("false", "0", "no", "n"):
        return False
    return default


def _facility_sensor_id(facility_id: str, sensor_id: str) -> str:
    return f"{facility_id}#{sensor_id}"


def _query_sensor_items(facility_id: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    token = None
    while True:
        kwargs: Dict[str, Any] = {
            "TableName": SENSOR_CURRENT_TABLE,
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
    plain = [_to_plain(x) for x in items]
    plain.sort(key=lambda x: str(x.get("facilitySensorId") or ""))
    return plain


def _get_sensor_item(facility_id: str, sensor_id: str) -> Optional[Dict[str, Any]]:
    fsid = _facility_sensor_id(facility_id, sensor_id)
    r = ddb.get_item(
        TableName=SENSOR_CURRENT_TABLE,
        Key={"facilityId": _av_s(facility_id), "facilitySensorId": _av_s(fsid)},
        ConsistentRead=True,
    )
    it = r.get("Item")
    return _to_plain(it) if it else None


def _query_org_items(facility_id: Optional[str] = None) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    if facility_id:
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
    else:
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


def _query_equipment_items(facility_id: Optional[str] = None) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    try:
        if facility_id:
            token = None
            while True:
                kwargs: Dict[str, Any] = {
                    "TableName": ORG_EQUIPMENT_CURRENT_TABLE,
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
        else:
            token = None
            while True:
                kwargs: Dict[str, Any] = {"TableName": ORG_EQUIPMENT_CURRENT_TABLE}
                if token:
                    kwargs["ExclusiveStartKey"] = token
                r = ddb.scan(**kwargs)
                items.extend(r.get("Items") or [])
                token = r.get("LastEvaluatedKey")
                if not token:
                    break
    except ClientError as e:
        err = (e.response or {}).get("Error", {})
        if err.get("Code") == "ResourceNotFoundException":
            return []
        raise
    return [_to_plain(x) for x in items]


def _alive_org_item(x: Dict[str, Any], as_of: datetime) -> bool:
    s = str(x.get("effectiveStart") or "")
    e = str(x.get("effectiveEnd") or "")
    if not s or not e:
        return False
    try:
        ds = datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)
        de = datetime.fromisoformat(e.replace("Z", "+00:00")).astimezone(timezone.utc)
    except Exception:
        return False
    return ds <= as_of < de and bool(x.get("isActive", True))


def _get_org_masters(facility_id: Optional[str], release_id: Optional[str]) -> Dict[str, Any]:
    as_of = _now_utc()
    items = _query_org_items(facility_id)
    out = []
    for x in items:
        if release_id and str(x.get("releaseId") or "") != release_id:
            continue
        if _alive_org_item(x, as_of):
            out.append(x)

    facilities = [x for x in out if x.get("entityType") == "FACILITY"]
    areas = [x for x in out if x.get("entityType") == "FLOOR"]
    lines = [x for x in out if x.get("entityType") == "LINE"]

    facilities.sort(key=lambda x: (x.get("sortOrder", 0), x.get("facilityId", "")))
    areas.sort(key=lambda x: (x.get("facilityId", ""), x.get("sortOrder", 0), x.get("floorId", "")))
    lines.sort(key=lambda x: (x.get("facilityId", ""), x.get("floorId", ""), x.get("sortOrder", 0), x.get("lineId", "")))
    equipments = _query_equipment_items(facility_id)
    equipments.sort(key=lambda x: (x.get("facilityId", ""), x.get("floorId", ""), x.get("lineId", ""), x.get("sortOrder", 0), x.get("equipmentId", "")))

    return {
        "facilities": [{"facilityId": x.get("facilityId", ""), "facilityName": x.get("facilityName", x.get("entityId", ""))} for x in facilities],
        "areas": [{"facilityId": x.get("facilityId", ""), "areaId": x.get("floorId", ""), "areaName": x.get("floorName", x.get("entityId", ""))} for x in areas],
        "lines": [{"facilityId": x.get("facilityId", ""), "areaId": x.get("floorId", ""), "lineId": x.get("lineId", ""), "lineName": x.get("lineName", x.get("entityId", ""))} for x in lines],
        "equipments": [
            {
                "facilityId": x.get("facilityId", ""),
                "areaId": x.get("floorId", ""),
                "lineId": x.get("lineId", ""),
                "equipmentId": x.get("equipmentId", ""),
                "equipmentName": x.get("equipmentName", x.get("equipmentId", "")),
            }
            for x in equipments
            if bool(x.get("isActive", True))
        ],
    }


def _normalize_circuit(raw: Dict[str, Any], old: Optional[Dict[str, Any]], key: str) -> Dict[str, Any]:
    base = (old or {}).get(key, {}) if isinstance(old, dict) else {}
    return {
        "target": _bool_any(raw.get("target"), _bool_any(base.get("target"), True)),
        "phaseSelectEnabled": _bool_any(raw.get("phaseSelectEnabled"), _bool_any(base.get("phaseSelectEnabled"), True)),
        "powerPhase": str(raw.get("powerPhase", base.get("powerPhase", ""))),
        "powerFactor": int(raw.get("powerFactor", base.get("powerFactor", 0)) or 0),
        "ctConnection": str(raw.get("ctConnection", base.get("ctConnection", ""))),
        "equipmentId": str(raw.get("equipmentId", base.get("equipmentId", ""))),
        "equipmentName": str(raw.get("equipmentName", raw.get("installationName", base.get("equipmentName", "")))),
    }


def _normalize_sensor_input(body: Dict[str, Any], release_id: Optional[str], old: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    facility_id = str(body.get("facilityId") or (old or {}).get("facilityId") or "").strip()
    sensor_id = str(body.get("sensorId") or (old or {}).get("sensorId") or "").strip()
    if not facility_id or not sensor_id:
        raise HttpError(400, "VALIDATION_ERROR", "facilityId and sensorId are required")

    model_id = str(body.get("modelId") or body.get("sensorModel") or (old or {}).get("modelId") or "").strip()
    if not model_id:
        raise HttpError(400, "VALIDATION_ERROR", "modelId is required")

    circuits_in = body.get("circuits") or {}
    old_circuits = (old or {}).get("circuits") if isinstance((old or {}).get("circuits"), dict) else {}

    if not isinstance(circuits_in, dict):
        raise HttpError(400, "VALIDATION_ERROR", "circuits must be object")

    circuits = {
        "A": _normalize_circuit(circuits_in.get("A", {}), old_circuits, "A"),
        "B": _normalize_circuit(circuits_in.get("B", {}), old_circuits, "B"),
        "C": _normalize_circuit(circuits_in.get("C", {}), old_circuits, "C"),
        "D": _normalize_circuit(circuits_in.get("D", {}), old_circuits, "D"),
    }

    facility_sensor_id = str(body.get("facilitySensorId") or (old or {}).get("facilitySensorId") or _facility_sensor_id(facility_id, sensor_id))

    return {
        "facilityId": facility_id,
        "facilitySensorId": facility_sensor_id,
        "sensorId": sensor_id,
        "modelId": model_id,
        "sensorModel": str(body.get("sensorModel") or (old or {}).get("sensorModel") or model_id),
        "sensorCode": str(body.get("sensorCode") or (old or {}).get("sensorCode") or sensor_id),
        "facilityName": str(body.get("facilityName") or (old or {}).get("facilityName") or facility_id),
        "areaId": str(body.get("areaId") or (old or {}).get("areaId") or ""),
        "areaName": str(body.get("areaName") or (old or {}).get("areaName") or ""),
        "lineId": str(body.get("lineId") or (old or {}).get("lineId") or ""),
        "lineName": str(body.get("lineName") or (old or {}).get("lineName") or ""),
        "floorId": str(body.get("floorId") or (old or {}).get("floorId") or body.get("areaId") or (old or {}).get("areaId") or ""),
        "floorName": str(body.get("floorName") or (old or {}).get("floorName") or body.get("areaName") or (old or {}).get("areaName") or ""),
        "measurementMode": str(body.get("measurementMode") or (old or {}).get("measurementMode") or "DETAIL"),
        "frequency": str(body.get("frequency") or (old or {}).get("frequency") or "50Hz"),
        "deviceName": str(body.get("deviceName") or (old or {}).get("deviceName") or ""),
        "description": str(body.get("description") or (old or {}).get("description") or ""),
        "isActive": _bool_any(body.get("isActive"), _bool_any((old or {}).get("isActive"), True)),
        "circuits": circuits,
        "validFrom": str(body.get("validFrom") or body.get("appliedAt") or (old or {}).get("validFrom") or _iso_now()),
        "releaseId": str(release_id or body.get("releaseId") or (old or {}).get("releaseId") or ""),
    }


def _build_item(norm: Dict[str, Any], actor: str, old: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    now_iso = _iso_now()
    version = int((old or {}).get("version") or 0) + 1
    created_at = str((old or {}).get("createdAt") or now_iso)
    created_by = str((old or {}).get("createdBy") or actor)

    item = {
        "facilityId": _av_s(norm["facilityId"]),
        "facilitySensorId": _av_s(norm["facilitySensorId"]),
        "sensorId": _av_s(norm["sensorId"]),
        "modelId": _av_s(norm["modelId"]),
        "sensorModel": _av_s(norm["sensorModel"]),
        "sensorCode": _av_s(norm["sensorCode"]),
        "facilityName": _av_s(norm["facilityName"]),
        "areaId": _av_s(norm["areaId"]),
        "areaName": _av_s(norm["areaName"]),
        "lineId": _av_s(norm["lineId"]),
        "lineName": _av_s(norm["lineName"]),
        "floorId": _av_s(norm["floorId"]),
        "floorName": _av_s(norm["floorName"]),
        "measurementMode": _av_s(norm["measurementMode"]),
        "frequency": _av_s(norm["frequency"]),
        "deviceName": _av_s(norm["deviceName"]),
        "description": _av_s(norm["description"]),
        "isActive": _av_bool(norm["isActive"]),
        "circuits": {"M": {k: {"M": {
            "target": _av_bool(v.get("target", True)),
            "phaseSelectEnabled": _av_bool(v.get("phaseSelectEnabled", True)),
            "powerPhase": _av_s(v.get("powerPhase", "")),
            "powerFactor": _av_n(int(v.get("powerFactor", 0) or 0)),
            "ctConnection": _av_s(v.get("ctConnection", "")),
            "equipmentId": _av_s(v.get("equipmentId", "")),
            "equipmentName": _av_s(v.get("equipmentName", "")),
        }} for k, v in norm["circuits"].items()}},
        "validFrom": _av_s(norm["validFrom"]),
        "releaseId": _av_s(norm["releaseId"]),
        "version": _av_n(version),
        "schemaVersion": _av_n(SCHEMA_VERSION),
        "createdAt": _av_s(created_at),
        "createdBy": _av_s(created_by),
        "updatedAt": _av_s(now_iso),
        "updatedBy": _av_s(actor),
        "source": _av_s("web"),
    }
    return item


def _search_items(body: Dict[str, Any], release_id: Optional[str]) -> List[Dict[str, Any]]:
    facility_id = str(body.get("facilityId") or "").strip()
    if not facility_id:
        raise HttpError(400, "VALIDATION_ERROR", "facilityId is required")

    area_id = str(body.get("areaId") or "").strip()
    line_id = str(body.get("lineId") or "").strip()
    sensor_id_like = str(body.get("sensorId") or "").strip()
    device_name_like = str(body.get("deviceName") or body.get("equipmentName") or "").strip()

    items = _query_sensor_items(facility_id)
    out: List[Dict[str, Any]] = []
    for x in items:
        if release_id and str(x.get("releaseId") or "") != release_id:
            continue
        if area_id and area_id not in (str(x.get("areaId") or ""), str(x.get("floorId") or "")):
            continue
        if line_id and line_id != str(x.get("lineId") or ""):
            continue
        if sensor_id_like and sensor_id_like not in str(x.get("sensorId") or ""):
            continue
        if device_name_like:
            dn = str(x.get("deviceName") or "")
            c = x.get("circuits") if isinstance(x.get("circuits"), dict) else {}
            eqs = []
            for ck in ("A", "B", "C", "D"):
                v = c.get(ck) if isinstance(c.get(ck), dict) else {}
                eqs.append(str(v.get("equipmentName") or ""))
            if not (device_name_like in dn or any(device_name_like in e for e in eqs)):
                continue
        out.append(x)
    out.sort(key=lambda y: (str(y.get("facilitySensorId") or ""), str(y.get("updatedAt") or "")))
    return out


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("utf-8").rstrip("=")


def _b64url_decode(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _make_preview_token(rows: List[Dict[str, Any]]) -> str:
    payload = {"exp": int((_now_utc() + timedelta(seconds=PREVIEW_TOKEN_TTL_SEC)).timestamp()), "rows": rows}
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


def _row_to_sensor_body(r: Dict[str, Any]) -> Dict[str, Any]:
    def c(prefix: str) -> Dict[str, Any]:
        return {
            "installationName": r[f"circuit{prefix}_installationName"],
            "target": _bool_any(r[f"circuit{prefix}_target"], True),
            "phaseSelectEnabled": _bool_any(r[f"circuit{prefix}_phaseSelectEnabled"], True),
            "powerPhase": r[f"circuit{prefix}_powerPhase"],
            "powerFactor": int(float(r[f"circuit{prefix}_powerFactor"] or 0)),
            "ctConnection": r[f"circuit{prefix}_ctConnection"],
        }

    return {
        "facilitySensorId": r["facilitySensorId"],
        "facilityId": r["facilityId"],
        "facilityName": r["facilityName"],
        "areaId": r["areaId"],
        "areaName": r["areaName"],
        "lineId": r["lineId"],
        "lineName": r["lineName"],
        "sensorId": r["sensorId"],
        "modelId": r["modelId"],
        "measurementMode": r["measurementMode"],
        "frequency": r["frequency"],
        "circuits": {"A": c("A"), "B": c("B"), "C": c("C"), "D": c("D")},
    }


def _sensor_csv_preview(body: Dict[str, Any], request_id: str, release_id: Optional[str]) -> Dict[str, Any]:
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
            body_row = _row_to_sensor_body(r)
            facility_id = str(body_row.get("facilityId") or "")
            sensor_id = str(body_row.get("sensorId") or "")
            old = _get_sensor_item(facility_id, sensor_id)
            n = _normalize_sensor_input(body_row, release_id=release_id, old=old)
            if old is None:
                to_create.append({"rowNo": row_no, "facilityId": facility_id, "sensorId": sensor_id, "reason": "new"})
                apply_rows.append(n)
            else:
                # compare essential fields
                old_cmp = {
                    "areaId": old.get("areaId"), "lineId": old.get("lineId"), "modelId": old.get("modelId"),
                    "measurementMode": old.get("measurementMode"), "frequency": old.get("frequency"),
                    "circuits": old.get("circuits"),
                }
                new_cmp = {
                    "areaId": n.get("areaId"), "lineId": n.get("lineId"), "modelId": n.get("modelId"),
                    "measurementMode": n.get("measurementMode"), "frequency": n.get("frequency"),
                    "circuits": n.get("circuits"),
                }
                if old_cmp == new_cmp:
                    unchanged.append({"rowNo": row_no, "facilityId": facility_id, "sensorId": sensor_id, "reason": "no changes"})
                else:
                    to_update.append({"rowNo": row_no, "facilityId": facility_id, "sensorId": sensor_id, "reason": "update existing"})
                    apply_rows.append(n)
        except Exception as e:
            invalid.append({"rowNo": row_no, "reason": str(e)})

    preview_token = _make_preview_token(apply_rows)
    return _resp(200, data={"previewToken": preview_token, "toCreate": to_create, "toUpdate": to_update, "unchanged": unchanged, "invalid": invalid}, request_id=request_id)


def _sensor_csv_apply(body: Dict[str, Any], actor: str, request_id: str, release_id: Optional[str]) -> Dict[str, Any]:
    token = str(body.get("previewToken") or "")
    if not token:
        raise HttpError(400, "VALIDATION_ERROR", "previewToken is required")

    rows = _read_preview_token(token)
    affected = 0
    for n in rows:
        if release_id:
            n["releaseId"] = release_id
        old = _get_sensor_item(str(n.get("facilityId") or ""), str(n.get("sensorId") or ""))
        item = _build_item(n, actor, old)
        ddb.put_item(TableName=SENSOR_CURRENT_TABLE, Item=item)
        affected += 1

    return _resp(200, data={"affectedCount": affected, "message": "applied"}, request_id=request_id)


def _create_or_update_sensor(body: Dict[str, Any], actor: str, request_id: str, release_id: Optional[str], create_only: bool) -> Dict[str, Any]:
    sensor_id = str(body.get("sensorId") or "").strip()
    facility_id = str(body.get("facilityId") or "").strip()
    old = _get_sensor_item(facility_id, sensor_id) if facility_id and sensor_id else None
    if create_only and old is not None:
        raise HttpError(409, "CONFLICT", "sensor already exists")
    if (not create_only) and old is None:
        raise HttpError(404, "NOT_FOUND", "sensor not found")

    norm = _normalize_sensor_input(body, release_id=release_id, old=old)
    item = _build_item(norm, actor, old)
    ddb.put_item(TableName=SENSOR_CURRENT_TABLE, Item=item)
    return _resp(200 if old else 201, data={"item": _to_plain(item), "message": "updated" if old else "created"}, request_id=request_id)


def _delete_sensor(body: Dict[str, Any], request_id: str, release_id: Optional[str]) -> Dict[str, Any]:
    facility_id = str(body.get("facilityId") or "").strip()
    sensor_id = str(body.get("sensorId") or "").strip()
    if not facility_id or not sensor_id:
        raise HttpError(400, "VALIDATION_ERROR", "facilityId and sensorId are required")

    old = _get_sensor_item(facility_id, sensor_id)
    if not old:
        raise HttpError(404, "NOT_FOUND", "sensor not found")
    if release_id and str(old.get("releaseId") or "") != release_id:
        raise HttpError(404, "NOT_FOUND", "sensor not found in this release")

    ddb.delete_item(
        TableName=SENSOR_CURRENT_TABLE,
        Key={"facilityId": _av_s(facility_id), "facilitySensorId": _av_s(_facility_sensor_id(facility_id, sensor_id))},
    )
    return _resp(200, data={"message": "deleted", "facilityId": facility_id, "sensorId": sensor_id}, request_id=request_id)


def _mark_sensor_applied(sensor_id: str, body: Dict[str, Any], actor: str, request_id: str) -> Dict[str, Any]:
    facility_id = str(body.get("facilityId") or "").strip()
    applied_at = str(body.get("appliedAt") or _iso_now())
    if not facility_id:
        raise HttpError(400, "VALIDATION_ERROR", "facilityId is required")

    old = _get_sensor_item(facility_id, sensor_id)
    if not old:
        raise HttpError(404, "NOT_FOUND", "sensor not found")

    body2 = dict(old)
    body2["validFrom"] = applied_at
    if body.get("releaseId"):
        body2["releaseId"] = str(body.get("releaseId"))
    norm = _normalize_sensor_input(body2, release_id=None, old=old)
    item = _build_item(norm, actor, old)
    ddb.put_item(TableName=SENSOR_CURRENT_TABLE, Item=item)
    return _resp(200, data={"item": _to_plain(item), "message": "applied"}, request_id=request_id)


def lambda_handler(event: Dict[str, Any], context: Any) -> Dict[str, Any]:
    method, path = _method_path(event)
    request_id = _request_id(event, context)
    actor = _actor(event)

    try:
        if method == "OPTIONS":
            return _resp(200, data={"ok": True}, request_id=request_id)

        # release scoped routes
        release_id: Optional[str] = None
        route_kind: Optional[str] = None
        parts = [p for p in path.split("/") if p]
        # /v1/releases/{releaseId}/sensor-masters[/csv/preview|apply]
        if len(parts) >= 4 and parts[0] == "v1" and parts[1] == "releases" and parts[3] == "sensor-masters":
            release_id = parts[2]
            route_kind = "base"
            if len(parts) == 6 and parts[4] == "csv" and parts[5] in ("preview", "apply"):
                route_kind = parts[5]

        # /v1/sensors/{sensorId}/applied
        if len(parts) == 4 and parts[0] == "v1" and parts[1] == "sensors" and parts[3] == "applied":
            if method != "POST":
                return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)
            body = _parse_body(event)
            return _mark_sensor_applied(parts[2], body, actor, request_id)

        if route_kind == "base":
            if method == "GET":
                masters = _get_org_masters(_q(event, "facilityId"), release_id)
                sensors: List[Dict[str, Any]] = []
                f = _q(event, "facilityId")
                if f:
                    payload = {
                        "facilityId": f,
                        "areaId": _q(event, "areaId", "") or "",
                        "lineId": _q(event, "lineId", "") or "",
                        "sensorId": _q(event, "sensorId", "") or "",
                        "deviceName": _q(event, "deviceName", "") or "",
                    }
                    sensors = _search_items(payload, release_id)
                return _resp(200, data={"masters": masters, "items": sensors}, request_id=request_id)
            body = _parse_body(event)
            if method == "POST":
                return _create_or_update_sensor(body, actor, request_id, release_id, create_only=True)
            if method == "PUT":
                return _create_or_update_sensor(body, actor, request_id, release_id, create_only=False)
            if method == "DELETE":
                return _delete_sensor(body, request_id, release_id)
            return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)

        if route_kind == "preview":
            if method != "POST":
                return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)
            body = _parse_body(event)
            return _sensor_csv_preview(body, request_id, release_id)

        if route_kind == "apply":
            if method != "POST":
                return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)
            body = _parse_body(event)
            return _sensor_csv_apply(body, actor, request_id, release_id)

        # backward compatible old routes
        if path == "/sensors/masters":
            if method != "GET":
                return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)
            masters = _get_org_masters(None, None)
            return _resp(200, data=masters, request_id=request_id)

        if path == "/sensors":
            if method == "GET":
                return _resp(200, data={"items": [], "note": "初期表示は空。検索は POST /sensors/search を使用してください。"}, request_id=request_id)
            if method == "POST":
                body = _parse_body(event)
                return _create_or_update_sensor(body, actor, request_id, None, create_only=True)
            return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)

        if path == "/sensors/search":
            if method != "POST":
                return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)
            body = _parse_body(event)
            # frontend compatibility: facilityName is effectively facilityId selector
            if not body.get("facilityId") and body.get("facilityName"):
                body["facilityId"] = body.get("facilityName")
            if not body.get("areaId") and body.get("areaName"):
                body["areaId"] = body.get("areaName")
            if not body.get("lineId") and body.get("lineName"):
                body["lineId"] = body.get("lineName")
            items = _search_items(body, None)
            return _resp(200, data={"items": items}, request_id=request_id)

        if path.startswith("/sensors/"):
            sid = [p for p in path.split("/") if p][1] if len([p for p in path.split("/") if p]) >= 2 else ""
            body = _parse_body(event)
            if method == "PUT":
                body["sensorId"] = sid
                if not body.get("facilityId"):
                    body["facilityId"] = _q(event, "facilityId") or ""
                return _create_or_update_sensor(body, actor, request_id, None, create_only=False)
            if method == "DELETE":
                req = {"sensorId": sid, "facilityId": body.get("facilityId") or _q(event, "facilityId") or ""}
                return _delete_sensor(req, request_id, None)
            if method == "GET":
                facility_id = _q(event, "facilityId") or str(body.get("facilityId") or "")
                if not facility_id:
                    raise HttpError(400, "VALIDATION_ERROR", "facilityId is required")
                it = _get_sensor_item(facility_id, sid)
                if not it:
                    raise HttpError(404, "NOT_FOUND", "sensor not found")
                return _resp(200, data={"item": it}, request_id=request_id)
            return _resp(405, err={"code": "METHOD_NOT_ALLOWED", "message": "not allowed"}, request_id=request_id)

        return _resp(404, err={"code": "NOT_FOUND", "message": "not found"}, request_id=request_id)

    except HttpError as e:
        return _resp(e.status, err={"code": e.code, "message": e.message}, request_id=request_id)
    except ClientError as e:
        return _resp(500, err={"code": "DDB_ERROR", "message": str(e)}, request_id=request_id)
    except Exception as e:
        return _resp(500, err={"code": "INTERNAL_ERROR", "message": str(e)}, request_id=request_id)
