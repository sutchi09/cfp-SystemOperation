# mobile/facilities_tester Lambda

Cognito の `client_credentials` でトークンを取得し、
以下を順番に実行するテスト用 Lambda。
1. `GET /v1/facilities`
2. 取得結果の `items[0].facilityId` を使って `POST /v1/sensor-configs/current/export`

## 必須環境変数
- `COGNITO_DOMAIN`
  - 例: `cfp-upload-auth.auth.ap-northeast-1.amazoncognito.com`
- `COGNITO_CLIENT_ID`
- `COGNITO_CLIENT_SECRET`
- `FACILITIES_API_URL`
  - 例: `https://xxxxx.execute-api.ap-northeast-1.amazonaws.com/prod/v1/facilities`
- `SENSOR_EXPORT_API_URL`
  - 例: `https://xxxxx.execute-api.ap-northeast-1.amazonaws.com/prod/v1/sensor-configs/current/export`

## 任意環境変数
- `COGNITO_SCOPE`
  - 例: `api.aitf-upload/facilities.read`
- `ACTIVE_ONLY`（default: `true`）
- `LOG_LEVEL`（default: `INFO`）

## 戻り値
- `facilityCount`
- `selectedFacilityId`
- `facilities`（APIレスポンス本体）
- `sensorExport`（APIレスポンス本体）

## 備考
- CloudWatch Logs に facilities レスポンスを出力する。
- テスト用途のため、レスポンスにも結果をそのまま含める。
