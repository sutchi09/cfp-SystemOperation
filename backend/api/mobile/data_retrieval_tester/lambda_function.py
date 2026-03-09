# -*- coding: utf-8 -*-
import base64
import json
import logging
import os
import urllib.parse
import urllib.request
from typing import Any, Dict, Optional, Tuple
from urllib.error import HTTPError


logger = logging.getLogger()
logger.setLevel(os.environ.get("LOG_LEVEL", "INFO"))


COGNITO_DOMAIN = os.environ["COGNITO_DOMAIN"]
COGNITO_CLIENT_ID = os.environ["COGNITO_CLIENT_ID"]
COGNITO_CLIENT_SECRET = os.environ["COGNITO_CLIENT_SECRET"]
COGNITO_SCOPE = os.environ.get("COGNITO_SCOPE", "").strip()

FACILITIES_API_URL = os.environ["FACILITIES_API_URL"]
SENSOR_EXPORT_API_URL = os.environ["SENSOR_EXPORT_API_URL"]

# FACILITIES | SENSOR_EXPORT
TEST_MODE = os.environ.get("TEST_MODE", "FACILITIES").strip().upper()
ACTIVE_ONLY = os.environ.get("ACTIVE_ONLY", "true").strip().lower()
DEFAULT_FACILITY_ID = os.environ.get("DEFAULT_FACILITY_ID", "").strip()
AUTO_SELECT_FIRST_FACILITY = os.environ.get("AUTO_SELECT_FIRST_FACILITY", "true").strip().lower() in ("1", "true", "yes", "on")


class HttpError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _resp(status: int, data: Any = None, err: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json; charset=utf-8"},
        "body": json.dumps(
            {
                "data": data if err is None else None,
                "error": err,
            },
            ensure_ascii=False,
        ),
    }


def _get_access_token() -> Tuple[str, Dict[str, Any]]:
    token_url = f"https://{COGNITO_DOMAIN}/oauth2/token"
    auth = base64.b64encode(f"{COGNITO_CLIENT_ID}:{COGNITO_CLIENT_SECRET}".encode("utf-8")).decode("utf-8")

    params: Dict[str, str] = {"grant_type": "client_credentials"}
    if COGNITO_SCOPE:
        params["scope"] = COGNITO_SCOPE
    data = urllib.parse.urlencode(params).encode("utf-8")

    req = urllib.request.Request(
        token_url,
        data=data,
        headers={
            "Authorization": f"Basic {auth}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )
    logger.info("request token endpoint domain=%s scope=%s", COGNITO_DOMAIN, COGNITO_SCOPE)
    with urllib.request.urlopen(req, timeout=20) as res:
        raw = res.read().decode("utf-8", errors="replace")
        token_res = json.loads(raw)
        access_token = token_res.get("access_token")
        if not access_token:
            raise HttpError(500, "TOKEN_ERROR", "access_token not found in token response")
        return str(access_token), token_res


def _decode_jwt_payload_without_verify(jwt_token: str) -> Dict[str, Any]:
    try:
        parts = jwt_token.split(".")
        if len(parts) < 2:
            return {}
        payload_b64 = parts[1]
        pad = "=" * (-len(payload_b64) % 4)
        decoded = base64.urlsafe_b64decode(payload_b64 + pad).decode("utf-8", errors="replace")
        d = json.loads(decoded)
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _read_json_response(res: Any) -> Dict[str, Any]:
    body = res.read().decode("utf-8", errors="replace")
    try:
        return json.loads(body)
    except json.JSONDecodeError:
        return {"raw": body}


def _call_facilities_api(access_token: str) -> Dict[str, Any]:
    qs = urllib.parse.urlencode({"activeOnly": ACTIVE_ONLY})
    url = FACILITIES_API_URL if "?" in FACILITIES_API_URL else f"{FACILITIES_API_URL}?{qs}"

    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
        },
        method="GET",
    )
    logger.info("request facilities api url=%s activeOnly=%s", url, ACTIVE_ONLY)
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            logger.info("facilities api status=%s", res.status)
            return _read_json_response(res)
    except HTTPError as he:
        err_body = he.read().decode("utf-8", errors="replace")
        logger.error("facilities api failed status=%s body=%s", he.code, err_body)
        raise HttpError(he.code, "FACILITIES_API_ERROR", err_body)


def _extract_facility_id(event: Dict[str, Any], facilities_res: Dict[str, Any]) -> str:
    direct = str(event.get("facilityId") or "").strip()
    if direct:
        return direct

    qs = event.get("queryStringParameters") or {}
    if isinstance(qs, dict):
        qid = str(qs.get("facilityId") or "").strip()
        if qid:
            return qid

    body = event.get("body")
    if isinstance(body, str) and body.strip():
        try:
            obj = json.loads(body)
            if isinstance(obj, dict):
                bid = str(obj.get("facilityId") or "").strip()
                if bid:
                    return bid
        except Exception:
            pass

    if DEFAULT_FACILITY_ID:
        return DEFAULT_FACILITY_ID

    if AUTO_SELECT_FIRST_FACILITY:
        root = facilities_res.get("data") if isinstance(facilities_res.get("data"), dict) else facilities_res
        items = root.get("items") if isinstance(root, dict) else []
        if isinstance(items, list) and items and isinstance(items[0], dict):
            return str(items[0].get("facilityId") or "")
    return ""


def _call_sensor_export_api(access_token: str, facility_id: str) -> Dict[str, Any]:
    if not facility_id:
        raise HttpError(400, "VALIDATION_ERROR", "facilityId is required for SENSOR_EXPORT mode")

    req_body = {
        "facilityId": facility_id,
        "fileType": "csv",
        "locale": "ja-JP",
        "timeZone": "Asia/Tokyo",
    }
    req = urllib.request.Request(
        SENSOR_EXPORT_API_URL,
        data=json.dumps(req_body, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    logger.info("request sensor export api url=%s facilityId=%s", SENSOR_EXPORT_API_URL, facility_id)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            logger.info("sensor export api status=%s", res.status)
            return _read_json_response(res)
    except HTTPError as he:
        err_body = he.read().decode("utf-8", errors="replace")
        logger.error("sensor export api failed status=%s body=%s", he.code, err_body)
        raise HttpError(he.code, "SENSOR_EXPORT_API_ERROR", err_body)


def _extract_facility_items(facilities_res: Dict[str, Any]) -> List[Dict[str, Any]]:
    root = facilities_res.get("data") if isinstance(facilities_res.get("data"), dict) else facilities_res
    if not isinstance(root, dict):
        return []
    items = root.get("items")
    if not isinstance(items, list):
        return []
    return [x for x in items if isinstance(x, dict)]


def _try_sensor_export_with_fallback(access_token: str, primary_facility_id: str, facilities_res: Dict[str, Any]) -> Tuple[str, Dict[str, Any], List[Dict[str, str]]]:
    tried: List[Dict[str, str]] = []
    candidates: List[str] = []
    if primary_facility_id:
        candidates.append(primary_facility_id)
    candidates.extend(
        [
            str(x.get("facilityId") or "").strip()
            for x in _extract_facility_items(facilities_res)
            if str(x.get("facilityId") or "").strip()
        ]
    )
    # unique keep-order
    seen = set()
    uniq_candidates: List[str] = []
    for c in candidates:
        if c and c not in seen:
            seen.add(c)
            uniq_candidates.append(c)

    last_error: Optional[HttpError] = None
    for fid in uniq_candidates:
        try:
            res = _call_sensor_export_api(access_token, fid)
            return fid, res, tried
        except HttpError as he:
            tried.append({"facilityId": fid, "status": str(he.status), "code": he.code})
            # facility not found のみ次候補へ
            if he.status == 404 and "FACILITY_NOT_FOUND" in (he.message or ""):
                last_error = he
                continue
            raise

    if last_error:
        raise last_error
    raise HttpError(404, "FACILITY_NOT_FOUND", "no exportable facility found")


def lambda_handler(event, context):
    try:
        if TEST_MODE not in ("FACILITIES", "SENSOR_EXPORT"):
            raise HttpError(400, "VALIDATION_ERROR", f"invalid TEST_MODE: {TEST_MODE}")

        access_token, token_res = _get_access_token()
        payload = _decode_jwt_payload_without_verify(access_token)

        facilities_res = _call_facilities_api(access_token)

        if TEST_MODE == "FACILITIES":
            return _resp(
                200,
                {
                    "mode": TEST_MODE,
                    "tokenType": token_res.get("token_type"),
                    "expiresIn": token_res.get("expires_in"),
                    "tokenScope": payload.get("scope"),
                    "facilities": facilities_res,
                },
            )

        facility_id = _extract_facility_id(event, facilities_res)
        selected_facility_id, export_res, tried = _try_sensor_export_with_fallback(access_token, facility_id, facilities_res)
        return _resp(
            200,
            {
                "mode": TEST_MODE,
                "tokenType": token_res.get("token_type"),
                "expiresIn": token_res.get("expires_in"),
                "tokenScope": payload.get("scope"),
                "selectedFacilityId": selected_facility_id,
                "fallbackTried": tried,
                "facilities": facilities_res,
                "sensorExport": export_res,
            },
        )
    except HttpError as he:
        return _resp(he.status, err={"code": he.code, "message": he.message})
    except Exception as e:
        logger.exception("mobile data retrieval tester failed")
        return _resp(500, err={"code": "INTERNAL_ERROR", "message": str(e)})
