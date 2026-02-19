# Login Lambda (`POST /auth/login`)

## 1. 対象
- 実装: `backend/api/auth/login/lambda_function.py`
- 役割: Cognito `InitiateAuth(USER_PASSWORD_AUTH)` によるログイン認証

## 2. 入力
- HTTP Method: `POST`
- Body(JSON):
  - `username: string` (必須)
  - `password: string` (必須)

## 3. 出力
- 正常系 `200`
  - `access_token`
  - `id_token`
  - `expires_in`
  - `token_type`
  - `refresh_token` (返る場合のみ)
- 異常系
  - `error.code`
  - `error.message`

## 4. 環境変数
- `USER_POOL_CLIENT_ID` (必須)
- `USER_POOL_CLIENT_SECRET` (任意: App Client Secret ありの場合に使用)
- `USER_POOL_ID` (現実装では未使用)

## 5. エラーマッピング
- `NotAuthorizedException` / `UserNotFoundException` -> `401 INVALID_CREDENTIALS`
- `UserNotConfirmedException` -> `403 USER_NOT_CONFIRMED`
- `PasswordResetRequiredException` -> `403 PASSWORD_RESET_REQUIRED`
- `TooManyRequestsException` -> `429 TOO_MANY_REQUESTS`
- `LimitExceededException` -> `429 LIMIT_EXCEEDED`
- `InvalidParameterException` -> `400 INVALID_PARAMETER`
- `InvalidPasswordException` -> `400 INVALID_PASSWORD`
- `ResourceNotFoundException` -> `500 COGNITO_RESOURCE_NOT_FOUND`
- その他 -> `500 AUTH_ERROR`

## 6. 補足
- `ChallengeName` が返る場合は `409 CHALLENGE_REQUIRED` を返却。
- レスポンスヘッダは `Cache-Control: no-store` を付与。
