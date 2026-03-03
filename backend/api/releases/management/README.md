# release management Lambda

## 実装
- `backend/api/releases/management/lambda_function.py`

## 想定ルート
- `GET /v1/releases?facilityId=...`
- `POST /v1/releases`
- `PUT /v1/releases/{releaseId}`
- `DELETE /v1/releases/{releaseId}`（論理無効化）
- `POST /v1/releases/{releaseId}/mobile-applied`

## 目的
- 期間版（release）を管理する
- `cloudConfiguredAt` と `mobileAppliedAt` を同一 release レコードで管理する
- 先行 PLANNED 版の上限（既定2件）を制御する

## 環境変数
- `RELEASE_TABLE_NAME`（default: `cfp-ddb-release-meta`）
- `MAX_PLANNED_FUTURE`（default: `2`）
- `STAGE_PREFIX`（default: empty）
- `ALLOW_ORIGIN` / `ALLOW_HEADERS` / `ALLOW_METHODS`

## 備考
- API Gateway のルート配線は別テンプレートで追加が必要。
- 期間重複の厳密チェック（同一facility内の重複禁止）は次フェーズで追加予定。
