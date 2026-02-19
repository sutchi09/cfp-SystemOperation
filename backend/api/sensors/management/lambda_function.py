import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Tuple, List

import boto3
from botocore.exceptions import ClientError

ddb = boto3.client("dynamodb")

# ---- Env ----
SENSORS_TABLE = os.environ.get("SENSORS_TABLE_NAME", "cfp-dynamodb-sensors-master-v2")
FACILITY_TABLE = os.environ.get("FACILITY_TABLE_NAME", "cfp-dynamodb-facility-master")
AREA_TABLE = os.environ.get("AREA_TABLE_NAME", "cfp-dynamodb-area-master")
LINE_TABLE = os.environ.get("LINE_TABLE_NAME", "cfp-dynamodb-line-master")

# API Gateway stage prefix (optional). Example: prod
STAGE_PREFIX = os.environ.get("STAGE_PREFIX", "").strip("/")

# CORS
ALLOW_ORIGIN = os.environ.get("ALLOW_ORIGIN", "*")
ALLOW_HEADERS = os.environ.get("ALLOW_HEADERS", "authorization,content-type")
ALLOW_METHODS = os.environ.get("ALLOW_METHODS", "OPTIONS,GET,POST,PUT,DELETE")


# ============================================================
# Utils
# ============================================================
def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _resp(status: int, body: Any = None, headers: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    h = {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": ALLOW_ORIGIN,
        "Access-Control-Allow-Headers": ALLOW_HEADERS,
        "Access-Control-Allow-Methods": ALLOW_METHODS,
    }
    if headers:
        h.update(headers)

    return {
        "statusCode": status,
        "headers": h,
        "body": "" if body is None else json.dumps(body, ensure_ascii=False),
    }


def _bad(msg: str, extra: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    payload = {"message": msg}
    if extra:
        payload["detail"] = extra
    return _resp(400, payload)


def _not_found(msg: str) -> Dict[str, Any]:
    return _resp(404, {"message": msg})


def _server_error(msg: str, err: Exception) -> Dict[str, Any]:
    return _resp(500, {"message": msg, "error": str(err)})


def _parse_json_body(event: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    body = event.get("body")
    if not body:
        return None, None
    try:
        if event.get("isBase64Encoded"):
            import base64
            body = base64.b64decode(body).decode("utf-8")
        return json.loads(body), None
    except Exception as e:
        return None, {"message": "Invalid JSON body", "error": str(e)}


def _normalize_path(path: str) -> str:
    """
    API Gateway の stage が path に含まれる場合に除去する。
    """
    if not path:
        return "/"

    # 1) stage prefix specified
    if STAGE_PREFIX:
        prefix = f"/{STAGE_PREFIX}"
        if path == prefix:
            return "/"
        if path.startswith(prefix + "/"):
            return path[len(prefix):] or "/"

    # 2) fallback normalize: /{stage}/sensors... -> /sensors...
    parts = [p for p in path.split("/") if p]
    if len(parts) >= 2 and parts[1] in ("sensors",):
        return "/" + "/".join(parts[1:])

    return path


def _get_method_path(event: Dict[str, Any]) -> Tuple[str, str]:
    """
    HTTP API(v2) / REST API(v1) のイベント差を吸収して method/path を安定取得する
    """
    rc = event.get("requestContext") or {}
    http = rc.get("http") or {}

    method = (http.get("method") or event.get("httpMethod") or "").upper()
    raw_path = (
        http.get("path")
        or event.get("rawPath")
        or rc.get("path")
        or event.get("path")
        or ""
    )
    return method, _normalize_path(raw_path)


def _q(event: Dict[str, Any], key: str) -> Optional[str]:
    qs = event.get("queryStringParameters") or {}
    v = qs.get(key)
    return v if v not in ("", None) else None


def _path_param_sensor_id(path: str) -> Optional[str]:
    parts = [p for p in path.split("/") if p]
    if len(parts) >= 2 and parts[0] == "sensors":
        return parts[1]
    return None


def _av_s(v: str) -> Dict[str, str]:
    return {"S": v}


def _av_n(v: int) -> Dict[str, str]:
    return {"N": str(int(v))}


def _av_bool(v: bool) -> Dict[str, bool]:
    return {"BOOL": bool(v)}


def _item_to_plain(item: Dict[str, Any]) -> Dict[str, Any]:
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
            out[k] = _item_to_plain(av["M"])
        elif "L" in av:
            out[k] = [_item_to_plain(x["M"]) if "M" in x else x for x in av["L"]]
        else:
            out[k] = av
    return out


def _facility_sensor_id(facility_id: str, sensor_id: str) -> str:
    # facilityId#sensorId
    return f"{facility_id}#{sensor_id}"


def _scan_all_pages(table_name: str, limit: int = 1000) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    last_key = None
    while True:
        kwargs: Dict[str, Any] = {"TableName": table_name, "Limit": limit}
        if last_key:
            kwargs["ExclusiveStartKey"] = last_key
        r = ddb.scan(**kwargs)
        items.extend(r.get("Items") or [])
        last_key = r.get("LastEvaluatedKey")
        if not last_key:
            break
    return items


def _line_pk(facility_id: str, area_id: str) -> str:
    # 指定通り：facilityId-areaId
    return f"{facility_id}-{area_id}"


# ============================================================
# DynamoDB Ops (masters)
# ============================================================
def _facility_exists(facility_id: str) -> bool:
    try:
        r = ddb.get_item(
            TableName=FACILITY_TABLE,
            Key={"facilityId": _av_s(facility_id)},
            ConsistentRead=True,
        )
        return "Item" in r
    except ClientError:
        return False


def _area_exists(facility_id: str, area_id: str) -> bool:
    try:
        r = ddb.get_item(
            TableName=AREA_TABLE,
            Key={"facilityId": _av_s(facility_id), "areaId": _av_s(area_id)},
            ConsistentRead=True,
        )
        return "Item" in r
    except ClientError:
        return False


def _line_exists(facility_id: str, area_id: str, line_id: str) -> bool:
    pk = _line_pk(facility_id, area_id)  # matsuo_1-1F
    try:
        r = ddb.get_item(
            TableName=LINE_TABLE,
            Key={
                "facilityId-areaId": _av_s(pk),  # ★ここを facilityAreaKey → facilityId-areaId
                "lineId": _av_s(line_id),
            },
            ConsistentRead=True,
        )
        return "Item" in r
    except ClientError:
        return False


def _get_masters_all() -> Dict[str, Any]:
    facilities = [_item_to_plain(x) for x in _scan_all_pages(FACILITY_TABLE)]
    areas = [_item_to_plain(x) for x in _scan_all_pages(AREA_TABLE)]
    lines_raw = [_item_to_plain(x) for x in _scan_all_pages(LINE_TABLE)]

    lines: List[Dict[str, Any]] = []
    for l in lines_raw:
        # ★実データは facilityId-areaId
        fa = str(l.get("facilityId-areaId") or l.get("facilityAreaKey") or "")
        if fa and "-" in fa:
            fid, aid = fa.split("-", 1)
            l.setdefault("facilityId", fid)
            l.setdefault("areaId", aid)
        lines.append(l)

    facilities.sort(key=lambda x: (x.get("sortOrder", 999), x.get("facilityId", "")))
    areas.sort(key=lambda x: (x.get("facilityId", ""), x.get("sortOrder", 999), x.get("areaId", "")))
    lines.sort(key=lambda x: (x.get("facilityId", ""), x.get("areaId", ""), x.get("sortOrder", 999), x.get("lineId", "")))

    return {"facilities": facilities, "areas": areas, "lines": lines}


# ============================================================
# DynamoDB Ops (sensors)
# ============================================================
def _get_item_by_pk(fsid: str, section_id: int) -> Optional[Dict[str, Any]]:
    r = ddb.get_item(
        TableName=SENSORS_TABLE,
        Key={"facilitySensorId": _av_s(fsid), "sensorsectionId": _av_n(section_id)},
        ConsistentRead=True,
    )
    return r.get("Item")


def _query_all_by_fsid(fsid: str) -> List[Dict[str, Any]]:
    r = ddb.query(
        TableName=SENSORS_TABLE,
        KeyConditionExpression="facilitySensorId = :pk",
        ExpressionAttributeValues={":pk": _av_s(fsid)},
    )
    return r.get("Items") or []


def _scan_search_sensors(
    facility_id: str,
    area_id: Optional[str],
    line_id: Optional[str],
    sensor_id_contains: Optional[str],
    equipment_name_contains: Optional[str],
    only_root: bool = True,
) -> List[Dict[str, Any]]:
    expr_names: Dict[str, str] = {
        "#facilityId": "facilityId",
    }
    expr_vals: Dict[str, Any] = {
        ":facilityId": _av_s(facility_id),
    }

    filters = ["#facilityId = :facilityId"]

    # ✅ areaId / lineId は任意
    if area_id:
        expr_names["#areaId"] = "areaId"
        expr_vals[":areaId"] = _av_s(area_id)
        filters.append("#areaId = :areaId")

    if line_id:
        expr_names["#lineId"] = "lineId"
        expr_vals[":lineId"] = _av_s(line_id)
        filters.append("#lineId = :lineId")

    # ✅ 共通センサーだけに絞るかどうか
    if only_root:
        expr_names["#sensorsectionId"] = "sensorsectionId"
        expr_vals[":root"] = _av_n(0)
        filters.append("#sensorsectionId = :root")

    if sensor_id_contains:
        expr_names["#sensorId"] = "sensorId"
        expr_vals[":sensorIdLike"] = _av_s(sensor_id_contains)
        filters.append("contains(#sensorId, :sensorIdLike)")

    if equipment_name_contains:
        expr_names["#deviceName"] = "deviceName"
        expr_names["#equipmentName"] = "equipmentName"
        expr_vals[":eqLike"] = _av_s(equipment_name_contains)
        filters.append("(contains(#deviceName, :eqLike) OR contains(#equipmentName, :eqLike))")

    fe = " AND ".join(filters)

    items: List[Dict[str, Any]] = []
    last_key = None
    while True:
        kwargs: Dict[str, Any] = {
            "TableName": SENSORS_TABLE,
            "FilterExpression": fe,
            "ExpressionAttributeNames": expr_names,
            "ExpressionAttributeValues": expr_vals,
            "Limit": 1000,
        }
        if last_key:
            kwargs["ExclusiveStartKey"] = last_key

        r = ddb.scan(**kwargs)
        items.extend(r.get("Items") or [])
        last_key = r.get("LastEvaluatedKey")
        if not last_key:
            break

    return items


# ============================================================
# Handlers
# ============================================================
def handle_get_masters(event: Dict[str, Any]) -> Dict[str, Any]:
    """
    GET /sensors/masters
      - ページ遷移時に呼ぶ想定（工場/エリア/ラインを返す）
    """
    try:
        masters = _get_masters_all()
        return _resp(200, masters)
    except ClientError as e:
        return _server_error("Failed to get masters", e)


def handle_get_sensors(event: Dict[str, Any]) -> Dict[str, Any]:
    """
    GET /sensors
      - 初期表示でScanを走らせないため、空配列を返す（要件通り）
    """
    return _resp(200, {"items": [], "note": "初期表示は空。検索は POST /sensors/search を使用してください。"})


def handle_search_sensors(event: Dict[str, Any]) -> Dict[str, Any]:
    body, err = _parse_json_body(event)
    if err:
        return _bad(err["message"], {"error": err["error"]})
    if not body:
        return _bad("Body is required")

    facility_id = body.get("facilityId")
    area_id = body.get("areaId")
    line_id = body.get("lineId")
    sensor_id = body.get("sensorId")
    equipment_name = body.get("equipmentName")

    # ✅ 必須は facilityId のみ
    missing = [k for k in ["facilityId"] if not body.get(k)]
    if missing:
        return _bad("Missing required fields", {"missing": missing})

    # ✅ マスタ整合性（段階的）
    if not _facility_exists(str(facility_id)):
        return _bad("facilityId not found in facility master", {"facilityId": facility_id})

    if area_id:
        if not _area_exists(str(facility_id), str(area_id)):
            return _bad("areaId not found in area master", {"facilityId": facility_id, "areaId": area_id})

    if line_id:
        # lineId があるなら areaId も必須（facilityIdだけだと line の所属が確定できない）
        if not area_id:
            return _bad("areaId is required when lineId is provided", {"facilityId": facility_id, "lineId": line_id})

        if not _line_exists(str(facility_id), str(area_id), str(line_id)):
            return _bad("lineId not found in line master", {"facilityId": facility_id, "areaId": area_id, "lineId": line_id})

    try:
        items = _scan_search_sensors(
            facility_id=str(facility_id),
            area_id=str(area_id).strip() if area_id else None,
            line_id=str(line_id).strip() if line_id else None,
            sensor_id_contains=str(sensor_id).strip() if sensor_id else None,
            equipment_name_contains=str(equipment_name).strip() if equipment_name else None,
            only_root=True,
        )
        plain = [_item_to_plain(i) for i in items]
        plain.sort(key=lambda x: (x.get("facilitySensorId", ""), x.get("sensorId", ""), int(x.get("sensorsectionId", 0) or 0)))
        return _resp(200, {"items": plain, "note": " "})
    except ClientError as e:
        return _server_error("Failed to search sensors", e)


def handle_create_sensor(event: Dict[str, Any]) -> Dict[str, Any]:
    """
    POST /sensors
    body required:
      facilityId, areaId, lineId, sensorId
    optional:
      deviceName, description, isActive, modelId, sensorCode, equipmentName
    """
    body, err = _parse_json_body(event)
    if err:
        return _bad(err["message"], {"error": err["error"]})
    if not body:
        return _bad("Body is required")

    facility_id = body.get("facilityId")
    area_id = body.get("areaId")
    line_id = body.get("lineId")
    sensor_id = body.get("sensorId")

    device_name = body.get("deviceName", "")
    equipment_name = body.get("equipmentName", "")
    description = body.get("description", "")
    is_active = body.get("isActive", True)

    # 既存項目も受けられるように（テーブルに無くても保存可能）
    model_id = body.get("modelId", "")
    sensor_code = body.get("sensorCode", "")

    missing = [k for k in ["facilityId", "areaId", "lineId"] if not body.get(k)]
    if missing:
        return _bad("Missing required fields", {"missing": missing})

    # マスタ整合性
    if not _facility_exists(str(facility_id)):
        return _bad("facilityId not found in facility master", {"facilityId": facility_id})
    if not _area_exists(str(facility_id), str(area_id)):
        return _bad("areaId not found in area master", {"facilityId": facility_id, "areaId": area_id})
    if not _line_exists(str(facility_id), str(area_id), str(line_id)):
        return _bad("lineId not found in line master", {"facilityId": facility_id, "areaId": area_id, "lineId": line_id})

    now = _now_iso()
    fsid = _facility_sensor_id(str(facility_id), str(sensor_id))

    item = {
        "facilitySensorId": _av_s(fsid),
        "sensorsectionId": _av_n(0),
        "facilityId": _av_s(str(facility_id)),
        "areaId": _av_s(str(area_id)),
        "lineId": _av_s(str(line_id)),
        "sensorId": _av_s(str(sensor_id)),
        "deviceName": _av_s(str(device_name)),
        "equipmentName": _av_s(str(equipment_name)),
        "description": _av_s(str(description)),
        "modelId": _av_s(str(model_id)),
        "sensorCode": _av_s(str(sensor_code)),
        "isActive": _av_bool(bool(is_active)),
        "createdAt": _av_s(now),
        "updatedAt": _av_s(now),
    }

    try:
        ddb.put_item(
            TableName=SENSORS_TABLE,
            Item=item,
            ConditionExpression="attribute_not_exists(facilitySensorId) AND attribute_not_exists(sensorsectionId)",
        )
        return _resp(201, {"message": "created", "item": _item_to_plain(item)})
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return _bad("Sensor already exists (same facilitySensorId + sensorsectionId=0)")
        return _server_error("Failed to create sensor", e)


def handle_update_sensor(event: Dict[str, Any], path_sensor_id: str) -> Dict[str, Any]:
    """
    PUT /sensors/{sensorId}
      - facilityId 必須（GSIなし前提）
    updatable:
      areaId, lineId, deviceName, equipmentName, description, isActive, modelId, sensorCode
    """
    body, err = _parse_json_body(event)
    if err:
        return _bad(err["message"], {"error": err["error"]})
    if not body:
        return _bad("Body is required")

    facility_id = _q(event, "facilityId") or body.get("facilityId")
    if not facility_id:
        return _bad("facilityId is required (query or body) for update without GSI")

    updatable = ["areaId", "lineId", "deviceName", "equipmentName", "description", "isActive", "modelId", "sensorCode"]
    updates = {k: body.get(k) for k in updatable if k in body}
    if not updates:
        return _bad("No updatable fields provided", {"allowed": updatable})

    # area/line が更新される場合はマスタ整合性もチェック
    area_id = updates.get("areaId")
    line_id = updates.get("lineId")
    if area_id is not None:
        if not _area_exists(str(facility_id), str(area_id)):
            return _bad("areaId not found in area master", {"facilityId": facility_id, "areaId": area_id})
    if line_id is not None:
        effective_area = str(area_id) if area_id is not None else str(body.get("areaId") or "")
        if not effective_area:
            return _bad("areaId is required when updating lineId", {"hint": "include areaId in body when updating lineId"})
        if not _line_exists(str(facility_id), effective_area, str(line_id)):
            return _bad("lineId not found in line master", {"facilityId": facility_id, "areaId": effective_area, "lineId": line_id})

    expr_names: Dict[str, str] = {}
    expr_values: Dict[str, Any] = {}
    set_exprs: List[str] = []

    for k, v in updates.items():
        nk = f"#{k}"
        vk = f":{k}"
        expr_names[nk] = k
        if k == "isActive":
            expr_values[vk] = _av_bool(bool(v))
        else:
            expr_values[vk] = _av_s(str(v))
        set_exprs.append(f"{nk} = {vk}")

    expr_names["#updatedAt"] = "updatedAt"
    expr_values[":updatedAt"] = _av_s(_now_iso())
    set_exprs.append("#updatedAt = :updatedAt")

    fsid = _facility_sensor_id(str(facility_id), str(path_sensor_id))

    try:
        r = ddb.update_item(
            TableName=SENSORS_TABLE,
            Key={"facilitySensorId": _av_s(fsid), "sensorsectionId": _av_n(0)},
            UpdateExpression="SET " + ", ".join(set_exprs),
            ExpressionAttributeNames=expr_names,
            ExpressionAttributeValues=expr_values,
            ConditionExpression="attribute_exists(facilitySensorId) AND attribute_exists(sensorsectionId)",
            ReturnValues="ALL_NEW",
        )
        return _resp(200, {"message": "updated", "item": _item_to_plain(r["Attributes"])})
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return _not_found("Sensor not found")
        return _server_error("Failed to update sensor", e)


def handle_delete_sensor(event: Dict[str, Any], path_sensor_id: str) -> Dict[str, Any]:
    """
    DELETE /sensors/{sensorId}
      - facilityId 必須（GSIなし前提）
      - PK配下（本体+計測点）をまとめて削除
    """
    body, _ = _parse_json_body(event)
    facility_id = _q(event, "facilityId") or (body.get("facilityId") if body else None)
    if not facility_id:
        return _bad("facilityId is required (query or body) for delete without GSI")

    fsid = _facility_sensor_id(str(facility_id), str(path_sensor_id))

    try:
        items = _query_all_by_fsid(fsid)
        if not items:
            return _not_found("Sensor not found")

        delete_reqs = []
        for it in items:
            p = _item_to_plain(it)
            delete_reqs.append(
                {
                    "DeleteRequest": {
                        "Key": {
                            "facilitySensorId": _av_s(p["facilitySensorId"]),
                            "sensorsectionId": _av_n(int(p["sensorsectionId"])),
                        }
                    }
                }
            )

        for i in range(0, len(delete_reqs), 25):
            chunk = delete_reqs[i: i + 25]
            ddb.batch_write_item(RequestItems={SENSORS_TABLE: chunk})

        return _resp(200, {"message": "deleted", "facilitySensorId": fsid, "deletedCount": len(delete_reqs)})
    except ClientError as e:
        return _server_error("Failed to delete sensor", e)


# ============================================================
# Main entry
# ============================================================
def lambda_handler(event, context):
    print(event)
    method, path = _get_method_path(event)

    # CORS preflight
    if method == "OPTIONS":
        return _resp(204, None)

    try:
        # ---- masters (NEW) ----
        if path == "/sensors/masters":
            if method == "GET":
                return handle_get_masters(event)
            return _resp(405, {"message": "Method Not Allowed"})

        # ---- search (NEW) ----
        if path == "/sensors/search":
            if method == "POST":
                return handle_search_sensors(event)
            return _resp(405, {"message": "Method Not Allowed"})

        # ---- /sensors ----
        if path == "/sensors":
            if method == "GET":
                return handle_get_sensors(event)
            if method == "POST":
                return handle_create_sensor(event)
            return _resp(405, {"message": "Method Not Allowed"})

        # ---- /sensors/{sensorId} ----
        if path.startswith("/sensors/"):
            sid = _path_param_sensor_id(path)
            if not sid:
                return _resp(404, {"message": "Not Found"})

            if method == "PUT":
                return handle_update_sensor(event, sid)
            if method == "DELETE":
                return handle_delete_sensor(event, sid)

            # API Gateway に無くても害はない（必要になったらRoute追加で使える）
            if method == "GET":
                facility_id = _q(event, "facilityId")
                if not facility_id:
                    return _bad("facilityId is required (query) without GSI", {"example": f"/sensors/{sid}?facilityId=matsuo_1"})
                fsid = _facility_sensor_id(str(facility_id), str(sid))
                item = _get_item_by_pk(fsid, 0)
                if not item:
                    return _not_found("Sensor not found")
                return _resp(200, {"item": _item_to_plain(item)})

            return _resp(405, {"message": "Method Not Allowed"})

        return _resp(404, {"message": "Not Found"})

    except Exception as e:
        return _server_error("Unhandled error", e)
