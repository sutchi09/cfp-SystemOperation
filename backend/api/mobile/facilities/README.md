# mobile/facilities Lambda

`GET /v1/facilities` 向けLambda。

## 概要
- `cfp-ddb-org-current` から `entityType=FACILITY` の行のみ取得して返却する。
- クエリ `activeOnly`（default: `true`）で `isActive` フィルタを切替可能。

## 環境変数
- `ORG_CURRENT_TABLE_NAME`（default: `cfp-ddb-org-current`）
- `STAGE_PREFIX`（任意。例: `prod`）
- `ALLOW_ORIGIN`（default: `*`）
- `ALLOW_HEADERS`（default: `authorization,content-type`）
- `ALLOW_METHODS`（default: `OPTIONS,GET`）

## 補足
- `effectiveStart` / `effectiveEnd` がある場合は現在時刻（UTC）で有効期間内の工場のみ返却。

## レスポンス例
```json
{
  "items": [
    {
      "facilityId": "matsuo_1",
      "facilityName": "松尾工場",
      "schemaVersion": 1,
      "updatedAt": "2026-02-26T00:00:00Z"
    }
  ],
  "count": 1
}
```

## テストイベント例
```json
{
  "httpMethod": "GET",
  "path": "/v1/facilities",
  "queryStringParameters": {
    "activeOnly": "true"
  }
}
```
