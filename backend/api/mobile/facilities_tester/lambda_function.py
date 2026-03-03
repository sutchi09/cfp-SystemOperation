# -*- coding: utf-8 -*-
import base64
import json
import logging
import os
import urllib.parse
import urllib.request
from urllib.error import HTTPError
from typing import Dict, Tuple

logger = logging.getLogger()
logger.setLevel(os.environ.get("LOG_LEVEL", "INFO"))


def _get_access_token() -> Tuple[str, Dict[str, str]]:
    domain = os.environ["COGNITO_DOMAIN"]  # e.g. xxxxx.auth.ap-northeast-1.amazoncognito.com
    client_id = os.environ["COGNITO_CLIENT_ID"]
    client_secret = os.environ["COGNITO_CLIENT_SECRET"]
    scope = os.environ.get("COGNITO_SCOPE", "").strip()

    token_url = f"https://{domain}/oauth2/token"
    auth = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()

    params = {"grant_type": "client_credentials"}
    if scope:
        params["scope"] = scope
    data = urllib.parse.urlencode(params).encode()

    req = urllib.request.Request(
        token_url,
        data=data,
        headers={
            "Authorization": f"Basic {auth}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )

    logger.info("request token endpoint domain=%s scope=%s", domain, scope)
    with urllib.request.urlopen(req, timeout=20) as res:
        raw = res.read().decode("utf-8", errors="replace")
        token_res = json.loads(raw)
        access_token = token_res.get("access_token")
        if not access_token:
            raise RuntimeError("access_token not found in token response")
        return access_token, token_res


def _decode_jwt_payload_without_verify(jwt_token: str) -> Dict:
    try:
        parts = jwt_token.split(".")
        if len(parts) < 2:
            return {}
        payload_b64 = parts[1]
        pad = "=" * (-len(payload_b64) % 4)
        decoded = base64.urlsafe_b64decode(payload_b64 + pad).decode("utf-8", errors="replace")
        data = json.loads(decoded)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _call_facilities_api(access_token: str) -> Dict:
    facilities_api_url = os.environ["FACILITIES_API_URL"]  # e.g. https://xxx.execute-api.../prod/v1/facilities
    active_only = os.environ.get("ACTIVE_ONLY", "true").strip().lower()
    qs = urllib.parse.urlencode({"activeOnly": active_only})
    url = f"{facilities_api_url}?{qs}" if "?" not in facilities_api_url else facilities_api_url

    logger.info("request facilities api url=%s activeOnly=%s", url, active_only)
    logger.info("authorization header prefix=%s", access_token[:16])

    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
        },
        method="GET",
    )

    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            body = res.read().decode("utf-8", errors="replace")
            content_type = res.headers.get("Content-Type", "")
            logger.info("facilities api status=%s contentType=%s", res.status, content_type)
            try:
                return json.loads(body)
            except json.JSONDecodeError:
                return {"raw": body}
    except HTTPError as he:
        err_body = ""
        try:
            err_body = he.read().decode("utf-8", errors="replace")
        except Exception:
            err_body = "<failed-to-read-error-body>"
        logger.error(
            "facilities api HTTPError status=%s reason=%s headers=%s body=%s",
            he.code,
            he.reason,
            dict(he.headers.items()) if he.headers else {},
            err_body,
        )
        raise


def _extract_first_facility_id(facilities_res: Dict) -> str:
    items = facilities_res.get("items") or []
    if not isinstance(items, list) or not items:
        raise RuntimeError("facilities items is empty")
    first = items[0] if isinstance(items[0], dict) else {}
    facility_id = first.get("facilityId")
    if not facility_id:
        raise RuntimeError("facilityId not found in first item")
    return str(facility_id)


def _call_sensor_export_api(access_token: str, facility_id: str) -> Dict:
    export_api_url = os.environ["SENSOR_EXPORT_API_URL"]  # e.g. https://xxx/prod/v1/sensor-configs/current/export
    req_body = {
        "facilityId": facility_id,
        "fileType": "csv",
        "locale": "ja-JP",
        "timeZone": "Asia/Tokyo",
    }
    logger.info("request sensor export api url=%s facilityId=%s", export_api_url, facility_id)

    req = urllib.request.Request(
        export_api_url,
        data=json.dumps(req_body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            body = res.read().decode("utf-8", errors="replace")
            content_type = res.headers.get("Content-Type", "")
            logger.info("sensor export api status=%s contentType=%s", res.status, content_type)
            try:
                return json.loads(body)
            except json.JSONDecodeError:
                return {"raw": body}
    except HTTPError as he:
        err_body = ""
        try:
            err_body = he.read().decode("utf-8", errors="replace")
        except Exception:
            err_body = "<failed-to-read-error-body>"
        logger.error(
            "sensor export api HTTPError status=%s reason=%s headers=%s body=%s",
            he.code,
            he.reason,
            dict(he.headers.items()) if he.headers else {},
            err_body,
        )
        raise


def lambda_handler(event, context):
    try:
        access_token, token_res = _get_access_token()
        logger.info("token acquired. token_type=%s expires_in=%s",
                    token_res.get("token_type"), token_res.get("expires_in"))
        payload = _decode_jwt_payload_without_verify(access_token)
        logger.info(
            "token payload summary client_id=%s scope=%s token_use=%s aud=%s iss=%s",
            payload.get("client_id"),
            payload.get("scope"),
            payload.get("token_use"),
            payload.get("aud"),
            payload.get("iss"),
        )

        facilities_res = _call_facilities_api(access_token)
        logger.info("facilities response: %s", json.dumps(facilities_res, ensure_ascii=False))
        first_facility_id = _extract_first_facility_id(facilities_res)

        sensor_export_res = _call_sensor_export_api(access_token, first_facility_id)
        logger.info("sensor export response: %s", json.dumps(sensor_export_res, ensure_ascii=False))

        return {
            "statusCode": 200,
            "headers": {"Content-Type": "application/json; charset=utf-8"},
            "body": json.dumps(
                {
                    "message": "ok",
                    "tokenType": token_res.get("token_type"),
                    "expiresIn": token_res.get("expires_in"),
                    "facilityCount": facilities_res.get("count") if isinstance(facilities_res, dict) else None,
                    "selectedFacilityId": first_facility_id,
                    "facilities": facilities_res,
                    "sensorExport": sensor_export_res,
                },
                ensure_ascii=False,
            ),
        }
    except Exception as e:
        logger.exception("facilities tester failed")
        return {
            "statusCode": 500,
            "headers": {"Content-Type": "application/json; charset=utf-8"},
            "body": json.dumps({"message": "error", "error": str(e)}, ensure_ascii=False),
        }
