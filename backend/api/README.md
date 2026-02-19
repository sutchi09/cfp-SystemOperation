# backend/api

API機能で利用するデータと実装を管理するディレクトリ。

## 管理対象
- エンドポイント実装
- リクエスト/レスポンスの型定義
- 入力バリデーション
- API単位のユースケースロジック
- API関連のテストデータ（必要に応じて）

## 想定例
- 認証API
- ファイル一覧/ダウンロードAPI
- センサー管理API

## 関連設計書
- API Gateway 含む API 一覧は `docs/backend/api-management.md` を参照。

## 現在の実装
- `auth/login/lambda_function.py`
  - `POST /auth/login` 用 Lambda（Cognito 認証）
- `auth/login/README.md`
  - ログイン Lambda の入出力/環境変数/エラー仕様
- `downloads/createzip/lambda_function.py`
  - `GET /downloads/file` と `POST /downloads/create-zip` を扱うファイルDL Lambda
- `downloads/createzip/README.md`
  - ファイルDL Lambda の入出力/環境変数/エラー仕様
- `files/index/lambda_function.py`
  - `GET /files` 用 Lambda（`files.json` 取得）
- `files/index/README.md`
  - files index Lambda の入出力/環境変数/エラー仕様
- `sensors/management/lambda_function.py`
  - センサー管理 API (`/sensors*`) 用 Lambda
- `sensors/management/README.md`
  - センサー管理 Lambda の入出力/環境変数/エラー仕様
