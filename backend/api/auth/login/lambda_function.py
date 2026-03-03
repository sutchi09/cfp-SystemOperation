import os
import json
import base64
import hmac
import hashlib
import logging
from typing import Any, Dict, Optional

import boto3
from botocore.exceptions import ClientError

logger = logging.getLogger()
logger.setLevel(logging.INFO)

cognito = boto3.client("cognito-idp")


# =========================
# Env
# =========================
USER_POOL_ID = os.environ.get("USER_POOL_ID", "")
USER_POOL_CLIENT_ID = os.environ.get("USER_POOL_CLIENT_ID", "")
USER_POOL_CLIENT_SECRET = os.environ.get("USER_POOL_CLIENT_SECRET", "")  # optional


# =========================
# Helpers
# =========================
def _response(status_code: int, body: Dict[str, Any], headers: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    base_headers = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
    }
    if headers:
        base_headers.update(headers)

    return {
        "statusCode": status_code,
        "headers": base_headers,
        "body": json.dumps(body, ensure_ascii=False),
    }


def _parse_body(event: Dict[str, Any]) -> Dict[str, Any]:
    """
    HTTP API (Lambda proxy) event body parser:
    - body may be JSON string
    - may be base64-encoded
    """
    body = event.get("body")
    if body is None:
        return {}

    if event.get("isBase64Encoded"):
        body = base64.b64decode(body).decode("utf-8", errors="replace")

    if isinstance(body, str):
        body = body.strip()
        if not body:
            return {}
        try:
            return json.loads(body)
        except json.JSONDecodeError:
            # allow form-like or plain string? -> treat as invalid
            raise ValueError("Invalid JSON body")

    if isinstance(body, dict):
        return body

    raise ValueError("Invalid request body")


def _secret_hash(username: str) -> str:
    """
    SECRET_HASH = Base64(HMAC-SHA256(client_secret, username + client_id))
    Required only if app client has a secret.
    """
    msg = (username + USER_POOL_CLIENT_ID).encode("utf-8")
    key = USER_POOL_CLIENT_SECRET.encode("utf-8")
    digest = hmac.new(key, msg, hashlib.sha256).digest()
    return base64.b64encode(digest).decode("utf-8")


def _map_cognito_error(e: ClientError) -> Dict[str, Any]:
    """
    Cognito exceptions -> API error response mapping.
    Keep messages safe; do not leak internal details.
    """
    code = e.response.get("Error", {}).get("Code", "UnknownException")

    # typical error codes for InitiateAuth/AdminInitiateAuth
    mapping = {
        "NotAuthorizedException": (401, "INVALID_CREDENTIALS", "ユーザー名またはパスワードが正しくありません。"),
        "UserNotFoundException": (401, "INVALID_CREDENTIALS", "ユーザー名またはパスワードが正しくありません。"),
        "UserNotConfirmedException": (403, "USER_NOT_CONFIRMED", "ユーザーは未確認です。メール確認などを完了してください。"),
        "PasswordResetRequiredException": (403, "PASSWORD_RESET_REQUIRED", "パスワードの再設定が必要です。"),
        "TooManyRequestsException": (429, "TOO_MANY_REQUESTS", "リクエストが多すぎます。しばらくして再試行してください。"),
        "LimitExceededException": (429, "LIMIT_EXCEEDED", "試行回数が上限に達しました。しばらくして再試行してください。"),
        "InvalidParameterException": (400, "INVALID_PARAMETER", "入力パラメータが不正です。"),
        "InvalidPasswordException": (400, "INVALID_PASSWORD", "パスワード形式が不正です。"),
        "ResourceNotFoundException": (500, "COGNITO_RESOURCE_NOT_FOUND", "認証基盤の設定に問題があります。"),
    }

    status, err_code, msg = mapping.get(code, (500, "AUTH_ERROR", "認証処理でエラーが発生しました。"))
    logger.warning(f"Cognito error: {code}")
    return {"status": status, "code": err_code, "message": msg}


def _validate_env() -> Optional[Dict[str, Any]]:
    if not USER_POOL_CLIENT_ID:
        return _response(500, {"error": {"code": "MISSING_ENV", "message": "USER_POOL_CLIENT_ID is not set"}})
    # USER_POOL_ID は AdminInitiateAuth を使うなら必要。InitiateAuthのみなら必須ではないが、将来のためにチェックしてもOK
    # if not USER_POOL_ID:
    #     return _response(500, {"error": {"code": "MISSING_ENV", "message": "USER_POOL_ID is not set"}})
    return None


# =========================
# Main
# =========================
def lambda_handler(event, context):
    """
    POST /auth/login
    body: {"username": "...", "password": "..."}
    response: {"access_token","id_token","expires_in","token_type","refresh_token?"}
    """

    # Basic sanity check
    env_err = _validate_env()
    if env_err:
        return env_err

    # Only allow POST (optional, but safer)
    method = (
        event.get("requestContext", {})
            .get("http", {})
            .get("method")
    )
    if method and method.upper() != "POST":
        return _response(405, {"error": {"code": "METHOD_NOT_ALLOWED", "message": "POST のみ対応です。"}})

    try:
        payload = _parse_body(event)
    except ValueError as ve:
        return _response(400, {"error": {"code": "BAD_REQUEST", "message": str(ve)}})

    username = (payload.get("username") or "").strip()
    password = payload.get("password") or ""

    if not username or not password:
        return _response(
            400,
            {"error": {"code": "VALIDATION_ERROR", "message": "username と password は必須です。"}}
        )

    # Build AuthParameters
    auth_params = {
        "USERNAME": username,
        "PASSWORD": password,
    }
    if USER_POOL_CLIENT_SECRET:
        auth_params["SECRET_HASH"] = _secret_hash(username)

    try:
        # USER_PASSWORD_AUTH: username+password で token 取得
        # ※MFA 等で challenge が返るケースがある（その場合は 409 で返す）
        res = cognito.initiate_auth(
            AuthFlow="USER_PASSWORD_AUTH",
            ClientId=USER_POOL_CLIENT_ID,
            AuthParameters=auth_params,
        )

        if "ChallengeName" in res:
            # e.g., SMS_MFA, SOFTWARE_TOKEN_MFA, NEW_PASSWORD_REQUIRED
            challenge = res.get("ChallengeName")
            return _response(
                409,
                {
                    "error": {
                        "code": "CHALLENGE_REQUIRED",
                        "message": "追加認証が必要です。",
                        "challenge": challenge,
                        "session": res.get("Session"),
                    }
                },
            )

        auth = res.get("AuthenticationResult", {}) or {}
        out = {
            "access_token": auth.get("AccessToken"),
            "id_token": auth.get("IdToken"),
            "expires_in": auth.get("ExpiresIn"),
            "token_type": auth.get("TokenType"),
        }
        # RefreshToken は初回サインイン等の条件で返る（返らないこともある）
        if auth.get("RefreshToken"):
            out["refresh_token"] = auth.get("RefreshToken")

        # token 無いのは異常扱い
        if not out.get("access_token") or not out.get("id_token"):
            logger.error(f"Unexpected response: {res}")
            return _response(500, {"error": {"code": "AUTH_RESULT_INVALID", "message": "認証結果が不正です。"}})

        return _response(200, out)

    except ClientError as e:
        mapped = _map_cognito_error(e)
        return _response(mapped["status"], {"error": {"code": mapped["code"], "message": mapped["message"]}})
    except Exception as e:
        logger.exception("Unhandled error")
        return _response(500, {"error": {"code": "INTERNAL_ERROR", "message": "内部エラーが発生しました。"}})
