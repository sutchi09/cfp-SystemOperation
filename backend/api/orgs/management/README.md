# orgs/management Lambda

`/v1/orgs/masters` 系 API を1本で処理する Lambda。

## 対応ルート
- `GET /v1/orgs/masters`
- `POST /v1/orgs/masters`
- `PUT /v1/orgs/masters`
- `DELETE /v1/orgs/masters`
- `POST /v1/orgs/masters/csv/preview`
- `POST /v1/orgs/masters/csv/apply`
- `GET /v1/releases/{releaseId}/org-masters`
- `POST /v1/releases/{releaseId}/org-masters`
- `PUT /v1/releases/{releaseId}/org-masters`
- `DELETE /v1/releases/{releaseId}/org-masters`
- `POST /v1/releases/{releaseId}/org-masters/csv/preview`
- `POST /v1/releases/{releaseId}/org-masters/csv/apply`

## 必須環境変数
- `ORG_CURRENT_TABLE_NAME`（default: `cfp-ddb-org-current`）

## 任意環境変数
- `STAGE_PREFIX`（例: `prod`）
- `ALLOW_ORIGIN`（default: `*`）
- `ALLOW_HEADERS`（default: `authorization,content-type`）
- `ALLOW_METHODS`（default: `OPTIONS,GET,POST,PUT,DELETE`）
- `SCHEMA_VERSION`（default: `1`）
- `PREVIEW_TOKEN_SECRET`（previewToken のHMAC鍵）
- `PREVIEW_TOKEN_TTL_SEC`（default: `900`）
- `PREVIEW_MAX_ROWS`（default: `1000`）

## CSVヘッダー（固定）
```text
entityType,facilityId,facilityName,floorId,floorName,lineId,lineName,effectiveStart,effectiveEnd,isActive,sortOrder,remark
```

## 補足
- 削除は論理削除（`isActive=false` + `deletedAt/deletedBy`）。
- CSVは `preview -> apply` の2段階。
- previewToken は署名付きで、apply 時に検証する。
- releaseスコープルートでは `releaseId` を item に保持し、その release のデータのみ対象に処理する。
