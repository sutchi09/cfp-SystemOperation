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

## 追加方針
- バックエンド設計書は `docs/backend/` 配下に追加する。
- インフラ設計書は `docs/infra/` 配下に追加する。
- 画面/機能別に分割する場合は、各ドメイン配下に `screens/` や `features/` を作成する。
