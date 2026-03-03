# Lambda マッピング一覧

`backend` 配下の実装コードと、AWS上の Lambda 関数名の対応表です。  
関数名は「現在の運用名（確認済み）」を優先し、未確認は推奨名を記載しています。

## 1. Web API（`cfp-apigw-api-management`）

| 区分 | コード | Lambda関数名 | 備考 |
|---|---|---|---|
| 認証 | `backend/api/auth/login/lambda_function.py` | `cfp-lambda-login-management` | 確認済み |
| ファイル一覧 | `backend/api/files/index/lambda_function.py` | `cfp-lambda-filesindex-management` | 確認済み |
| ダウンロード/ZIP | `backend/api/downloads/createzip/lambda_function.py` | `cfp-lambda-createzip-management` | 確認済み |
| 工場マスタ管理 | `backend/api/orgs/management/lambda_function.py` | `cfp-lambda-orgs-management` | 確認済み |
| センサーマスタ管理 | `backend/api/sensors/management/lambda_function.py` | `cfp-lambda-sensors-management` | 確認済み |
| リリース管理 | `backend/api/releases/management/lambda_function.py` | `cfp-lambda-releases-management`（推奨） | ルート配線時に作成/紐付け |

## 2. Mobile API（`aitf-upload-api`）

| 区分 | コード | Lambda関数名 | 備考 |
|---|---|---|---|
| アップロードURL発行 | `backend/infra/cloudformation/mobile-upload-api.yaml` 内 `IssueUploadUrlFunction` | `${ProjectName}-issue-upload-url` | CloudFormation管理 |
| 工場一覧取得 | `backend/api/mobile/facilities/lambda_function.py` | `${ProjectName}-mobile-facilities`（推奨） | 手動作成時はこのコードをデプロイ |
| Current設定CSV出力 | `backend/api/mobile/current_export/lambda_function.py` | `${ProjectName}-mobile-current-export` | CloudFormationにリソース定義あり |
| 疎通テスト用 | `backend/api/mobile/facilities_tester/lambda_function.py` | 任意（例: `${ProjectName}-mobile-facilities-tester`） | 内部検証用 |

## 3. ETL / バッチ

| 区分 | コード | Lambda関数名 | 備考 |
|---|---|---|---|
| ETL本体 | `backend/api/etl/lambda_function.py` | 運用命名に依存 | S3 ETL処理 |
| RDS投入（単一テーブル） | `backend/api/etl/rds_loader/lambda_function.py` | 運用命名に依存 | 時間窓 + 台帳 |
| RDS投入（6分割） | `backend/api/etl/rds_loader_split/lambda_function.py` | 運用命名に依存 | 回路別テーブル |
| 履歴アーカイブ | `backend/batch/history_archive/lambda_function.py` | `${ProjectName}-archive-history` | `history-archive-pipeline.yaml` 管理 |

## 4. 運用ルール（推奨）

- 命名規則は `cfp-lambda-<domain>-management` で統一（Web API）。
- CloudFormation管理対象は、関数名をテンプレートの `FunctionName` で固定。
- 手動作成Lambdaは、この表に追記して「コードと関数名の1対1対応」を維持する。
