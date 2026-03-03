# backend

このディレクトリはバックエンド実装全体の管理領域です。

## 管理方針
- 実行ロジックは用途別フォルダ（`api/`, `batch/`）に分離する
- 永続化対象の定義やサンプルデータは `data/` に集約する
- 共通処理・共通型・共通設定は `shared/` に集約する

## 配下フォルダ
- `api/`: APIエンドポイント用の実装・入出力定義
- `batch/`: バッチ処理・定期ジョブ実装
- `data/`: データ定義、スキーマ、サンプル、移行関連
- `shared/`: API/バッチ横断の共通コード
- `infra/`: CloudFormation等のインフラ定義

## Lambda対応表
- `lambda-mapping.md`
  - コードパスとLambda関数名の対応一覧（Web / Mobile / ETL / Batch）
