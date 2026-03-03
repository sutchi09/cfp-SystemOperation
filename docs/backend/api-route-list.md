# API ルート一覧（最新）

このドキュメントは、現在の CloudFormation / OpenAPI 定義を元にした API ルート一覧です。  
Web 用 API Gateway と Mobile 用 API Gateway を分けて管理します。

## 1. Web API（`cfp-apigw-api-management`）
- 種別: API Gateway HTTP API
- 認証: `POST /auth/login` は Public、それ以外は Cognito JWT
- 参照: `docs/backend/api-management.md`

| Method | Path | 認証 | 備考 |
|---|---|---|---|
| POST | `/auth/login` | Public | Cognito ログイン |
| GET | `/sensors` | JWT | 初期表示用（空配列返却） |
| POST | `/sensors` | JWT | センサー新規作成 |
| POST | `/sensors/search` | JWT | センサー検索 |
| GET | `/sensors/masters` | JWT | 工場/エリア/ラインのマスタ取得 |
| PUT | `/sensors/{sensorId}` | JWT | センサー更新 |
| DELETE | `/sensors/{sensorId}` | JWT | センサー削除 |
| GET | `/files` | JWT | ファイル一覧取得 |
| GET | `/downloads/file` | JWT | 単体ファイルDL URL払い出し |
| POST | `/downloads/create-zip` | JWT | 複数ファイル ZIP 作成 + DL URL払い出し |
| GET | `/v1/orgs/masters` | JWT | 工場/フロア/ライン一覧取得（新規） |
| POST | `/v1/orgs/masters` | JWT | 工場/フロア/ライン単体追加（新規） |
| PUT | `/v1/orgs/masters` | JWT | 工場/フロア/ライン単体更新（新規） |
| DELETE | `/v1/orgs/masters` | JWT | 工場/フロア/ライン論理削除（新規） |
| POST | `/v1/orgs/masters/csv/preview` | JWT | CSV適用前プレビュー（新規） |
| POST | `/v1/orgs/masters/csv/apply` | JWT | CSV確定適用（新規） |
| GET | `/v1/releases` | JWT | リリース一覧取得 |
| POST | `/v1/releases` | JWT | リリース作成 |
| PUT | `/v1/releases/{releaseId}` | JWT | リリース更新 |
| DELETE | `/v1/releases/{releaseId}` | JWT | リリース無効化（論理） |
| POST | `/v1/releases/{releaseId}/mobile-applied` | JWT | モバイル反映時刻の記録 |
| GET | `/v1/releases/{releaseId}/org-masters` | JWT | リリース配下の工場マスタ取得 |
| POST | `/v1/releases/{releaseId}/org-masters` | JWT | リリース配下の工場マスタ作成 |
| PUT | `/v1/releases/{releaseId}/org-masters` | JWT | リリース配下の工場マスタ更新 |
| DELETE | `/v1/releases/{releaseId}/org-masters` | JWT | リリース配下の工場マスタ削除 |
| POST | `/v1/releases/{releaseId}/org-masters/csv/preview` | JWT | リリース配下CSVプレビュー |
| POST | `/v1/releases/{releaseId}/org-masters/csv/apply` | JWT | リリース配下CSV適用 |
| GET | `/v1/releases/{releaseId}/sensor-masters` | JWT | リリース配下のセンサーマスタ取得 |
| POST | `/v1/releases/{releaseId}/sensor-masters` | JWT | リリース配下のセンサーマスタ作成 |
| PUT | `/v1/releases/{releaseId}/sensor-masters` | JWT | リリース配下のセンサーマスタ更新 |
| DELETE | `/v1/releases/{releaseId}/sensor-masters` | JWT | リリース配下のセンサーマスタ削除 |
| POST | `/v1/releases/{releaseId}/sensor-masters/csv/preview` | JWT | リリース配下CSVプレビュー |
| POST | `/v1/releases/{releaseId}/sensor-masters/csv/apply` | JWT | リリース配下CSV適用 |
| POST | `/v1/sensors/{sensorId}/applied` | JWT | センサー設定のアプリ反映時刻記録 |

### Web 側の配線メモ
- 上記の `/v1/releases*` `/v1/releases/{releaseId}/org-masters*` `/v1/releases/{releaseId}/sensor-masters*` は Lambda 実装済み。
- API Gateway への最終ルート配線状況に合わせて本表を更新すること。

## 2. Mobile API（`aitf-upload-api`）
- 種別: API Gateway REST API
- 認証: Cognito User Pool Authorizer（client_credentials）
- 参照: `backend/infra/cloudformation/mobile-upload-api.yaml`

| Method | Path | 認証 | 備考 |
|---|---|---|---|
| POST | `/upload` | Cognito | 既存アップロード用 Presigned URL 取得 |
| GET | `/v1/facilities` | Cognito | 工場一覧取得 |
| POST | `/v1/sensor-configs/current/export` | Cognito | Current 設定 CSV の DL URL 取得（新規） |
