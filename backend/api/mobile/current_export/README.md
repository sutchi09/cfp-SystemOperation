# mobile/current_export Lambda

`POST /v1/sensor-configs/current/export` 向けLambda。

## 概要
- `facilityId` 指定で `cfp-ddb-sensor-setting-current` を `Query`
- CSVを生成してS3へ保存
- ダウンロード用PreSigned URLを返却

## 必須環境変数
- `SENSOR_CURRENT_TABLE_NAME`（default: `cfp-ddb-sensor-setting-current`）
- `EXPORT_BUCKET`

## 任意環境変数
- `EXPORT_PREFIX`（default: `mobile-export/current/`）
- `URL_EXPIRES_SEC`（default: `900`）
- `SSE`（default: `AES256`）
- `STAGE_PREFIX`（任意。例: `prod`）
- `ALLOW_ORIGIN`（default: `*`）
- `ALLOW_HEADERS`（default: `authorization,content-type`）
- `ALLOW_METHODS`（default: `OPTIONS,POST`）

## リクエスト例
```json
{
  "facilityId": "matsuo_1",
  "fileType": "csv",
  "locale": "ja-JP",
  "timeZone": "Asia/Tokyo"
}
```

## レスポンス例
```json
{
  "downloadUrl": "https://...presigned...",
  "expiresIn": 900,
  "fileName": "sensor-current-matsuo_1-20260226T120000Z.csv",
  "recordCount": 128,
  "generatedAt": "2026-02-26T12:00:00Z",
  "requestId": "request-id"
}
```
