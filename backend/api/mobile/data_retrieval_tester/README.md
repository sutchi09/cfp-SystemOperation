# mobile/data_retrieval_tester Lambda

Mobile APIのテスト用Lambda（Python 3.13）。

このLambdaは以下を実施します。
1. Cognito クライアントクレデンシャルでアクセストークン取得
2. トークン付きで Mobile API を呼び出し

## テスト切り替え（環境変数）

- `TEST_MODE=FACILITIES`
  - `GET /v1/facilities` を実行
- `TEST_MODE=SENSOR_EXPORT`
  - `GET /v1/facilities` 実行後、`POST /v1/sensor-configs/current/export` を実行

## 必須環境変数

- `COGNITO_DOMAIN`
- `COGNITO_CLIENT_ID`
- `COGNITO_CLIENT_SECRET`
- `COGNITO_SCOPE`
- `FACILITIES_API_URL`
- `SENSOR_EXPORT_API_URL`

## 任意環境変数

- `TEST_MODE`（default: `FACILITIES`）
- `ACTIVE_ONLY`（default: `true`）
- `DEFAULT_FACILITY_ID`（SENSOR_EXPORT時）
- `AUTO_SELECT_FIRST_FACILITY`（default: `true`）
- `LOG_LEVEL`（default: `INFO`）

## Lambdaテストイベント例

### 1) 工場一覧（`TEST_MODE=FACILITIES`）

```json
{}
```

### 2) センサーCSV出力（`TEST_MODE=SENSOR_EXPORT`）

facilityIdを明示する場合:

```json
{
  "facilityId": "matsuo_1"
}
```

facilityId未指定時:
- `DEFAULT_FACILITY_ID` があればそれを使用
- それもなければ `AUTO_SELECT_FIRST_FACILITY=true` の場合、工場一覧の先頭を使用
- 先頭facilityで `FACILITY_NOT_FOUND` が返った場合は、工場一覧の次候補へ自動フォールバック

## 返却形式

```json
{
  "data": {
    "mode": "FACILITIES or SENSOR_EXPORT",
    "...": "modeごとの結果"
  },
  "error": null
}
```
