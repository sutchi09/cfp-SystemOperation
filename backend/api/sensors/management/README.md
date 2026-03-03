# Sensors Management Lambda (`cfp-lambda-sensors-management`)

## 対象実装
- `backend/api/sensors/management/lambda_function.py`

## 対応ルート（最新）
- `GET /v1/releases/{releaseId}/sensor-masters`
- `POST /v1/releases/{releaseId}/sensor-masters`
- `PUT /v1/releases/{releaseId}/sensor-masters`
- `DELETE /v1/releases/{releaseId}/sensor-masters`
- `POST /v1/releases/{releaseId}/sensor-masters/csv/preview`
- `POST /v1/releases/{releaseId}/sensor-masters/csv/apply`
- `POST /v1/sensors/{sensorId}/applied`

## 後方互換ルート
- `GET /sensors/masters`
- `GET /sensors`
- `POST /sensors`
- `POST /sensors/search`
- `PUT /sensors/{sensorId}`
- `DELETE /sensors/{sensorId}`

## 環境変数
- `SENSOR_CURRENT_TABLE_NAME`（default: `cfp-ddb-sensor-setting-current`）
- `ORG_CURRENT_TABLE_NAME`（default: `cfp-ddb-org-current`）
- `STAGE_PREFIX`（任意）
- `SCHEMA_VERSION`（default: `1`）
- `PREVIEW_TOKEN_SECRET`
- `PREVIEW_TOKEN_TTL_SEC`（default: `900`）
- `PREVIEW_MAX_ROWS`（default: `1000`）
- `ALLOW_ORIGIN` / `ALLOW_HEADERS` / `ALLOW_METHODS`

## 仕様ポイント
- センサー設定は 1センサー1行（`PK=facilityId`, `SK=facilitySensorId`）で保存。
- `circuits` は `A/B/C/D` をMapで保持。
- releaseスコープルートは `releaseId` を現在値へ保存し、一覧取得時に同一 `releaseId` で絞り込む。
- CSVは `preview -> apply` の2段階。`previewToken` はHMAC署名付き。
