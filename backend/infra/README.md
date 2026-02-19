# backend/infra

インフラ定義（CloudFormation など）を管理するディレクトリ。

## 構成
- `cloudformation/dynamodb-tables.yaml`
  - モバイル/センサー向け DynamoDB テーブル一式
    - `cfp-ddb-org-current`
    - `cfp-ddb-org-history`
    - `cfp-ddb-sensor-setting-current`
    - `cfp-ddb-sensor-setting-prev`
    - `cfp-ddb-release-meta`
- `cloudformation/mobile-upload-api.yaml`
  - 既存 `/upload` を維持した API Gateway + Cognito + Lambda
  - 追加ルート:
    - `POST /v1/sensor-configs/current/export`
  - 追加Lambda:
    - `*-mobile-current-export`（Python3.13、デフォルト実装）

## メモ
- すべて `PAY_PER_REQUEST`
- GSI は今後の検索要件を想定して定義済み
- PITR/DeletionProtection はパラメータで有効化（デフォルト有効）
