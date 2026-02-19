# docs ディレクトリ構成

今後の設計書追加を見据え、`docs` はドメイン単位で管理する。

## 現在の構成
- `docs/frontend/overview.md`
  - フロントエンド設計書の目次・共通情報
- `docs/frontend/screens/login.md`
  - ログイン画面設計
- `docs/frontend/screens/sensor-data-download.md`
  - センサーデータDL画面設計
- `docs/frontend/screens/sensor-manager.md`
  - センサー設定管理画面設計
- `docs/backend/api-management.md`
  - センサー管理画面向け API 設計（API Gateway HTTP API + JWT Authorizer）
- `docs/backend/mobile-current-export-api.md`
  - スマホ向け Current 設定CSVエクスポート API 仕様（文章）
- `docs/backend/mobile-current-export-openapi.yaml`
  - スマホ向け Current 設定CSVエクスポート API 仕様（OpenAPI/Swagger）
- `docs/backend/mobile-data-retrieval-api.md`
  - スマホ向けデータ取得 API 仕様（工場一覧 + Current CSVエクスポート）
- `docs/backend/mobile-data-retrieval-openapi.yaml`
  - スマホ向けデータ取得 API 仕様（OpenAPI/Swagger）
- `docs/backend/dynamodb-table-design.md`
  - DynamoDB テーブル設計（統合版・全テーブル一覧＋詳細）

## 追加方針
- バックエンド設計書は `docs/backend/` 配下に追加する。
- インフラ設計書は `docs/infra/` 配下に追加する。
- 画面/機能別に分割する場合は、各ドメイン配下に `screens/` や `features/` を作成する。
