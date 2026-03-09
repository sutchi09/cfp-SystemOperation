# -*- coding: utf-8 -*-
import base64
import csv
import io
import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import boto3
from botocore.exceptions import ClientError

ddb = boto3.client("dynamodb")
s3 = boto3.client("s3")

SENSOR_CURRENT_TABLE = os.environ.get(
    "SENSOR_CURRENT_TABLE_NAME", "cfp-ddb-sensor-setting-current"
)
STAGE_PREFIX = os.environ.get("STAGE_PREFIX", "").strip("/")
EXPORT_BUCKET = os.environ["EXPORT_BUCKET"]
EXPORT_PREFIX = os.environ.get("EXPORT_PREFIX", "mobile-export/current/")
URL_EXPIRES_SEC = int(os.environ.get("URL_EXPIRES_SEC", "900"))
SSE = os.environ.get("SSE", "AES256")

CORS_ORIGIN = os.environ.get("ALLOW_ORIGIN", "*")
CORS_HEADERS = os.environ.get("ALLOW_HEADERS", "authorization,content-type")
CORS_METHODS = os.environ.get("ALLOW_METHODS", "OPTIONS,POST")


class HttpError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


CSV_HEADERS = [
    "facilityId",
    "facilityName",
    "areaId",
    "areaName",
    "lineId",
    "lineName",
    "facilitySensorId",
    "sensorId",
    "modelId",
    "sensorCode",
    "deviceName",
    "measurementMode",
    "frequency",
    "isActive",
    "circuitA_target",
    "circuitA_phaseSelectEnabled",
    "circuitA_powerPhase",
    "circuitA_powerFactor",
    "circuitA_ctConnection",
    "circuitA_equipmentId",
    "circuitA_equipmentName",
    "circuitB_target",
    "circuitB_phaseSelectEnabled",
    "circuitB_powerPhase",
    "circuitB_powerFactor",
    "circuitB_ctConnection",
    "circuitB_equipmentId",
    "circuitB_equipmentName",
    "circuitC_target",
    "circuitC_phaseSelectEnabled",
    "circuitC_powerPhase",
    "circuitC_powerFactor",
    "circuitC_ctConnection",
    "circuitC_equipmentId",
    "circuitC_equipmentName",
    "circuitD_target",
    "circuitD_phaseSelectEnabled",
    "circuitD_powerPhase",
    "circuitD_powerFactor",
    "circuitD_ctConnection",
    "circuitD_equipmentId",
    "circuitD_equipmentName",
    "validFrom",
    "updatedAt",
    "updatedBy",
    "source",
    "releaseId",
    "version",
    "schemaVersion",
]


def _resp(status: int, body: Any = None) -> Dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": "application/json; charset=utf-8",
            "Access-Control-Allow-Origin": CORS_ORIGIN,
            "Access-Control-Allow-Headers": CORS_HEADERS,
            "Access-Control-Allow-Methods": CORS_METHODS,
            "Cache-Control": "no-store",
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


def _request_id(event: Dict[str, Any], context: Any) -> str:
    rc = event.get("requestContext") or {}
    rid = rc.get("requestId")
    if rid:
        return str(rid)
    return str(getattr(context, "aws_request_id", ""))


def _parse_body(event: Dict[str, Any]) -> Dict[str, Any]:
    body = event.get("body")
    if body is None:
        return {}
    if event.get("isBase64Encoded"):
        body = base64.b64decode(body).decode("utf-8", errors="replace")
    if isinstance(body, str):
        t = body.strip()
        if not t:
            return {}
        try:
            data = json.loads(t)
        except json.JSONDecodeError:
            raise HttpError(400, "VALIDATION_ERROR", "invalid JSON body")
        if not isinstance(data, dict):
            raise HttpError(400, "VALIDATION_ERROR", "body must be object")
        return data
    if isinstance(body, dict):
        return body
    raise HttpError(400, "VALIDATION_ERROR", "invalid request body")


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


def _query_sensor_current(facility_id: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    token = None
    while True:
        kwargs: Dict[str, Any] = {
            "TableName": SENSOR_CURRENT_TABLE,
            "KeyConditionExpression": "facilityId = :pk",
            "ExpressionAttributeValues": {":pk": {"S": facility_id}},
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


def _circuit_val(circuits: Dict[str, Any], key: str, field: str) -> Any:
    c = circuits.get(key) if isinstance(circuits, dict) else None
    if not isinstance(c, dict):
        return ""
    v = c.get(field)
    if isinstance(v, bool):
        return "true" if v else "false"
    if v is None:
        return ""
    return str(v)


def _build_csv(rows: List[Dict[str, Any]]) -> str:
    buf = io.StringIO(newline="")
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(CSV_HEADERS)

    for r in rows:
        circuits = r.get("circuits") if isinstance(r.get("circuits"), dict) else {}
        row = [
            r.get("facilityId", ""),
            r.get("facilityName", ""),
            r.get("areaId", r.get("floorId", "")),
            r.get("areaName", r.get("floorName", "")),
            r.get("lineId", ""),
            r.get("lineName", ""),
            r.get("facilitySensorId", ""),
            r.get("sensorId", ""),
            r.get("modelId", r.get("sensorModel", "")),
            r.get("sensorCode", ""),
            r.get("deviceName", ""),
            r.get("measurementMode", ""),
            r.get("frequency", ""),
            "true" if bool(r.get("isActive", True)) else "false",
            _circuit_val(circuits, "A", "target"),
            _circuit_val(circuits, "A", "phaseSelectEnabled"),
            _circuit_val(circuits, "A", "powerPhase"),
            _circuit_val(circuits, "A", "powerFactor"),
            _circuit_val(circuits, "A", "ctConnection"),
            _circuit_val(circuits, "A", "equipmentId"),
            _circuit_val(circuits, "A", "equipmentName"),
            _circuit_val(circuits, "B", "target"),
            _circuit_val(circuits, "B", "phaseSelectEnabled"),
            _circuit_val(circuits, "B", "powerPhase"),
            _circuit_val(circuits, "B", "powerFactor"),
            _circuit_val(circuits, "B", "ctConnection"),
            _circuit_val(circuits, "B", "equipmentId"),
            _circuit_val(circuits, "B", "equipmentName"),
            _circuit_val(circuits, "C", "target"),
            _circuit_val(circuits, "C", "phaseSelectEnabled"),
            _circuit_val(circuits, "C", "powerPhase"),
            _circuit_val(circuits, "C", "powerFactor"),
            _circuit_val(circuits, "C", "ctConnection"),
            _circuit_val(circuits, "C", "equipmentId"),
            _circuit_val(circuits, "C", "equipmentName"),
            _circuit_val(circuits, "D", "target"),
            _circuit_val(circuits, "D", "phaseSelectEnabled"),
            _circuit_val(circuits, "D", "powerPhase"),
            _circuit_val(circuits, "D", "powerFactor"),
            _circuit_val(circuits, "D", "ctConnection"),
            _circuit_val(circuits, "D", "equipmentId"),
            _circuit_val(circuits, "D", "equipmentName"),
            r.get("validFrom", ""),
            r.get("updatedAt", ""),
            r.get("updatedBy", ""),
            r.get("source", ""),
            r.get("releaseId", ""),
            r.get("version", ""),
            r.get("schemaVersion", ""),
        ]
        w.writerow(row)
    return buf.getvalue()


def _upload_and_presign(facility_id: str, csv_text: str) -> Tuple[str, str]:
    now = datetime.now(timezone.utc)
    ts = now.strftime("%Y%m%dT%H%M%SZ")
    file_name = f"sensor-current-{facility_id}-{ts}.csv"
    key = f"{EXPORT_PREFIX.rstrip('/')}/{facility_id}/{ts}/{file_name}"

    put_kwargs: Dict[str, Any] = {
        "Bucket": EXPORT_BUCKET,
        "Key": key,
        "Body": csv_text.encode("utf-8-sig"),
        "ContentType": "text/csv; charset=utf-8",
        "CacheControl": "no-store",
    }
    if SSE:
        put_kwargs["ServerSideEncryption"] = SSE
    s3.put_object(**put_kwargs)

    url = s3.generate_presigned_url(
        ClientMethod="get_object",
        Params={
            "Bucket": EXPORT_BUCKET,
            "Key": key,
            "ResponseContentType": "text/csv; charset=utf-8",
            "ResponseContentDisposition": f'attachment; filename="{file_name}"',
        },
        ExpiresIn=URL_EXPIRES_SEC,
        HttpMethod="GET",
    )
    return url, file_name


def lambda_handler(event, context):
    method, path = _method_path(event)
    rid = _request_id(event, context)

    if method == "OPTIONS":
        return _resp(204, None)

    try:
        if method != "POST":
            return _resp(405, {"error": {"code": "METHOD_NOT_ALLOWED", "message": "POST only"}})
        if not path.endswith("/v1/sensor-configs/current/export"):
            return _resp(404, {"error": {"code": "NOT_FOUND", "message": f"not found: {method} {path}"}})

        body = _parse_body(event)
        facility_id = str(body.get("facilityId") or "").strip()
        if not facility_id:
            raise HttpError(400, "VALIDATION_ERROR", "facilityId is required")

        file_type = str(body.get("fileType") or "csv").strip().lower()
        if file_type != "csv":
            raise HttpError(400, "VALIDATION_ERROR", "fileType must be csv")

        rows = _query_sensor_current(facility_id)
        if not rows:
            raise HttpError(404, "FACILITY_NOT_FOUND", f"facilityId not found: {facility_id}")

        csv_text = _build_csv(rows)
        url, file_name = _upload_and_presign(facility_id, csv_text)
        generated_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

        return _resp(
            200,
            {
                "downloadUrl": url,
                "expiresIn": URL_EXPIRES_SEC,
                "fileName": file_name,
                "recordCount": len(rows),
                "generatedAt": generated_at,
                "requestId": rid,
            },
        )
    except HttpError as he:
        return _resp(he.status, {"error": {"code": he.code, "message": he.message}})
    except ClientError as ce:
        return _resp(500, {"error": {"code": "AWS_ERROR", "message": str(ce)}})
    except Exception as e:
        return _resp(500, {"error": {"code": "INTERNAL_ERROR", "message": str(e)}})
