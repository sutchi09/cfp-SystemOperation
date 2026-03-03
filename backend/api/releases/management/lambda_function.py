import json
import os
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import boto3
from botocore.exceptions import ClientError

ddb = boto3.client("dynamodb")

RELEASE_TABLE = os.environ.get("RELEASE_TABLE_NAME", "cfp-ddb-release-meta")
MAX_PLANNED_FUTURE = int(os.environ.get("MAX_PLANNED_FUTURE", "2"))
STAGE_PREFIX = os.environ.get("STAGE_PREFIX", "").strip("/")

CORS_ORIGIN = os.environ.get("ALLOW_ORIGIN", "*")
CORS_HEADERS = os.environ.get("ALLOW_HEADERS", "authorization,content-type")
CORS_METHODS = os.environ.get("ALLOW_METHODS", "OPTIONS,GET,POST,PUT,DELETE")


def _now_iso() -> str:
    return (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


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


def _bad(message: str, detail: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    payload = {"error": {"code": "VALIDATION_ERROR", "message": message}}
    if detail:
        payload["error"]["detail"] = detail
    return _resp(400, payload)


def _parse_json_body(event: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    body = event.get("body")
    if not body:
        return None, None
    try:
        if event.get("isBase64Encoded"):
            import base64

            body = base64.b64decode(body).decode("utf-8")
        return json.loads(body), None
    except Exception as e:
        return None, f"Invalid JSON body: {e}"


def _normalize_path(path: str) -> str:
    if not path:
        return "/"
    if STAGE_PREFIX:
        prefix = f"/{STAGE_PREFIX}"
        if path == prefix:
            return "/"
        if path.startswith(prefix + "/"):
            path = path[len(prefix):]
    parts = [p for p in path.split("/") if p]
    if len(parts) >= 2 and parts[0] != "v1" and parts[1] == "v1":
        path = "/" + "/".join(parts[1:])
    path = path.rstrip("/")
    return path if path else "/"


def _get_method_path(event: Dict[str, Any]) -> Tuple[str, str]:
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


def _to_av_s(v: str) -> Dict[str, str]:
    return {"S": v}


def _to_plain(item: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, av in item.items():
        if "S" in av:
            out[k] = av["S"]
        elif "N" in av:
            out[k] = int(av["N"]) if av["N"].isdigit() else float(av["N"])
        elif "BOOL" in av:
            out[k] = av["BOOL"]
        elif "NULL" in av:
            out[k] = None
        elif "M" in av:
            out[k] = _to_plain(av["M"])
    return out


def _scan_releases(facility_id: str) -> List[Dict[str, Any]]:
    try:
        r = ddb.query(
            TableName=RELEASE_TABLE,
            KeyConditionExpression="facilityId = :pk",
            ExpressionAttributeValues={":pk": _to_av_s(facility_id)},
        )
        return [_to_plain(x) for x in (r.get("Items") or [])]
    except ClientError as e:
        raise RuntimeError(f"DynamoDB query failed: {e}")


def _get_release(facility_id: str, release_id: str) -> Optional[Dict[str, Any]]:
    r = ddb.get_item(
        TableName=RELEASE_TABLE,
        Key={"facilityId": _to_av_s(facility_id), "releaseId": _to_av_s(release_id)},
        ConsistentRead=True,
    )
    item = r.get("Item")
    return _to_plain(item) if item else None


def _count_future_planned(items: List[Dict[str, Any]]) -> int:
    now = _now_iso()
    cnt = 0
    for it in items:
        status = str(it.get("status") or "").upper()
        start = str(it.get("effectiveStart") or "")
        if status == "PLANNED" and start > now:
            cnt += 1
    return cnt


def _create_release(body: Dict[str, Any]) -> Dict[str, Any]:
    facility_id = str(body.get("facilityId") or "").strip()
    effective_start = str(body.get("effectiveStart") or "").strip()
    effective_end = str(body.get("effectiveEnd") or "").strip()
    cloud_configured_at = str(body.get("cloudConfiguredAt") or _now_iso()).strip()
    summary = str(body.get("summary") or "").strip()

    if not facility_id or not effective_start or not effective_end:
        return _bad("facilityId, effectiveStart, effectiveEnd are required")
    if effective_end <= effective_start:
        return _bad("effectiveEnd must be later than effectiveStart")

    existing = _scan_releases(facility_id)
    if _count_future_planned(existing) >= MAX_PLANNED_FUTURE:
        return _bad(
            "planned future release limit exceeded",
            {"maxPlannedFuture": MAX_PLANNED_FUTURE},
        )

    release_id = body.get("releaseId") or f"rel-{uuid.uuid4().hex[:12]}"
    now = _now_iso()

    item = {
        "facilityId": _to_av_s(facility_id),
        "releaseId": _to_av_s(str(release_id)),
        "status": _to_av_s("PLANNED"),
        "effectiveStart": _to_av_s(effective_start),
        "effectiveEnd": _to_av_s(effective_end),
        "cloudConfiguredAt": _to_av_s(cloud_configured_at),
        "mobileAppliedAt": {"NULL": True},
        "summary": _to_av_s(summary),
        "schemaVersion": {"N": "1"},
        "createdAt": _to_av_s(now),
        "updatedAt": _to_av_s(now),
    }

    try:
        ddb.put_item(
            TableName=RELEASE_TABLE,
            Item=item,
            ConditionExpression="attribute_not_exists(facilityId) AND attribute_not_exists(releaseId)",
        )
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code")
        if code == "ConditionalCheckFailedException":
            return _bad("releaseId already exists", {"releaseId": release_id})
        return _resp(500, {"error": {"code": "DDB_ERROR", "message": str(e)}})

    return _resp(
        201,
        {
            "releaseId": release_id,
            "facilityId": facility_id,
            "status": "PLANNED",
            "effectiveStart": effective_start,
            "effectiveEnd": effective_end,
            "cloudConfiguredAt": cloud_configured_at,
            "mobileAppliedAt": None,
        },
    )


def _mobile_apply(release_id: str, body: Dict[str, Any], facility_id: str) -> Dict[str, Any]:
    if not facility_id:
        return _bad("facilityId is required")

    mobile_applied_at = str(body.get("mobileAppliedAt") or _now_iso())
    applied_by = str(body.get("appliedBy") or "").strip()
    now = _now_iso()

    try:
        r = ddb.update_item(
            TableName=RELEASE_TABLE,
            Key={"facilityId": _to_av_s(facility_id), "releaseId": _to_av_s(release_id)},
            UpdateExpression=(
                "SET mobileAppliedAt = :mobileAppliedAt, "
                "#status = :active, updatedAt = :updatedAt, appliedBy = :appliedBy"
            ),
            ExpressionAttributeNames={"#status": "status"},
            ExpressionAttributeValues={
                ":mobileAppliedAt": _to_av_s(mobile_applied_at),
                ":active": _to_av_s("ACTIVE"),
                ":updatedAt": _to_av_s(now),
                ":appliedBy": _to_av_s(applied_by),
            },
            ConditionExpression="attribute_exists(facilityId) AND attribute_exists(releaseId)",
            ReturnValues="ALL_NEW",
        )
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code")
        if code == "ConditionalCheckFailedException":
            return _resp(404, {"error": {"code": "NOT_FOUND", "message": "release not found"}})
        return _resp(500, {"error": {"code": "DDB_ERROR", "message": str(e)}})

    return _resp(200, {"item": _to_plain(r.get("Attributes") or {})})


def _update_release(release_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    facility_id = str(body.get("facilityId") or "").strip()
    if not facility_id:
        return _bad("facilityId is required")

    current = _get_release(facility_id, release_id)
    if not current:
        return _resp(404, {"error": {"code": "NOT_FOUND", "message": "release not found"}})

    effective_start = str(body.get("effectiveStart") or current.get("effectiveStart") or "").strip()
    effective_end = str(body.get("effectiveEnd") or current.get("effectiveEnd") or "").strip()
    cloud_configured_at = str(body.get("cloudConfiguredAt") or current.get("cloudConfiguredAt") or _now_iso()).strip()
    status = str(body.get("status") or current.get("status") or "PLANNED").strip().upper()
    summary = str(body.get("summary") or current.get("summary") or "").strip()

    if not effective_start or not effective_end:
        return _bad("effectiveStart, effectiveEnd are required")
    if effective_end <= effective_start:
        return _bad("effectiveEnd must be later than effectiveStart")
    if status not in ("PLANNED", "ACTIVE", "INACTIVE", "EXPIRED"):
        return _bad("status must be PLANNED/ACTIVE/INACTIVE/EXPIRED")

    now = _now_iso()
    expr = (
        "SET effectiveStart = :effectiveStart, effectiveEnd = :effectiveEnd, "
        "cloudConfiguredAt = :cloudConfiguredAt, #status = :status, summary = :summary, "
        "updatedAt = :updatedAt"
    )
    vals = {
        ":effectiveStart": _to_av_s(effective_start),
        ":effectiveEnd": _to_av_s(effective_end),
        ":cloudConfiguredAt": _to_av_s(cloud_configured_at),
        ":status": _to_av_s(status),
        ":summary": _to_av_s(summary),
        ":updatedAt": _to_av_s(now),
    }
    names = {"#status": "status"}

    try:
        r = ddb.update_item(
            TableName=RELEASE_TABLE,
            Key={"facilityId": _to_av_s(facility_id), "releaseId": _to_av_s(release_id)},
            UpdateExpression=expr,
            ExpressionAttributeValues=vals,
            ExpressionAttributeNames=names,
            ConditionExpression="attribute_exists(facilityId) AND attribute_exists(releaseId)",
            ReturnValues="ALL_NEW",
        )
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code")
        if code == "ConditionalCheckFailedException":
            return _resp(404, {"error": {"code": "NOT_FOUND", "message": "release not found"}})
        return _resp(500, {"error": {"code": "DDB_ERROR", "message": str(e)}})

    return _resp(200, {"item": _to_plain(r.get("Attributes") or {})})


def _delete_release(release_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    facility_id = str(body.get("facilityId") or "").strip()
    if not facility_id:
        return _bad("facilityId is required")
    now = _now_iso()
    try:
        r = ddb.update_item(
            TableName=RELEASE_TABLE,
            Key={"facilityId": _to_av_s(facility_id), "releaseId": _to_av_s(release_id)},
            UpdateExpression="SET #status = :inactive, updatedAt = :updatedAt",
            ExpressionAttributeNames={"#status": "status"},
            ExpressionAttributeValues={
                ":inactive": _to_av_s("INACTIVE"),
                ":updatedAt": _to_av_s(now),
            },
            ConditionExpression="attribute_exists(facilityId) AND attribute_exists(releaseId)",
            ReturnValues="ALL_NEW",
        )
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code")
        if code == "ConditionalCheckFailedException":
            return _resp(404, {"error": {"code": "NOT_FOUND", "message": "release not found"}})
        return _resp(500, {"error": {"code": "DDB_ERROR", "message": str(e)}})
    return _resp(200, {"item": _to_plain(r.get("Attributes") or {}), "message": "inactivated"})


def lambda_handler(event, context):
    method, path = _get_method_path(event)
    if method == "OPTIONS":
        return _resp(204, None)

    body, err = _parse_json_body(event)
    if err:
        return _bad(err)
    body = body or {}

    try:
        if method == "GET" and path.endswith("/v1/releases"):
            facility_id = (event.get("queryStringParameters") or {}).get("facilityId") or ""
            if not facility_id:
                return _bad("facilityId is required")
            items = _scan_releases(facility_id)
            items.sort(key=lambda x: str(x.get("effectiveStart") or ""))
            return _resp(200, {"items": items, "count": len(items)})

        if method == "POST" and path.endswith("/v1/releases"):
            return _create_release(body)

        if method == "POST" and "/v1/releases/" in path and path.endswith("/mobile-applied"):
            # /v1/releases/{releaseId}/mobile-applied
            parts = [p for p in path.split("/") if p]
            # ["v1","releases","{id}","mobile-applied"]
            if len(parts) < 4:
                return _resp(404, {"error": {"code": "NOT_FOUND", "message": "not found"}})
            release_id = parts[2]
            facility_id = str(body.get("facilityId") or "")
            return _mobile_apply(release_id, body, facility_id)

        if "/v1/releases/" in path:
            # /v1/releases/{releaseId}
            parts = [p for p in path.split("/") if p]
            if len(parts) == 3 and parts[0] == "v1" and parts[1] == "releases":
                release_id = parts[2]
                if method == "PUT":
                    return _update_release(release_id, body)
                if method == "DELETE":
                    return _delete_release(release_id, body)

        return _resp(404, {"error": {"code": "NOT_FOUND", "message": "not found"}})
    except Exception as e:
        return _resp(500, {"error": {"code": "INTERNAL_ERROR", "message": str(e)}})
