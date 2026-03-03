# センサー管理画面 API 設計書

## 1. 対象
- 対象システム: センサー管理画面（ログイン / センサー管理 / センサーデータDL）
- API 基盤: API Gateway HTTP API
- 認証方式: Cognito JWT Authorizer

## 2. API 全体構成
- API 名: `cfp-apigw-api-management`
- プロトコル: `HTTP`
- ステージ: `StageName`（`AutoDeploy: true`）
- CORS:
  - `AllowOrigins: *`
  - `AllowMethods: *`
  - `AllowHeaders: *`
  - `AllowCredentials: false`

## 3. 認証・認可
- Authorizer 名: `cfp-apigw-authorizer-management`
- 種別: `JWT`
- トークン取得元: `Authorization` ヘッダ
- Issuer: `https://cognito-idp.${AWS::Region}.amazonaws.com/${UserPool}`
- Audience: `UserPoolClient`
- 認証要否:
  - `POST /auth/login` のみ公開 API（JWT 不要）
  - その他は全て JWT 必須

## 4. Lambda Integration
- `POST /auth/login` -> `LoginFunction`
- `/sensors*` -> `SensorsFunction`
- `GET /files` -> `FilesIndexFunction`
- `GET /downloads/file` -> `CreateZipFunction`
- `POST /downloads/create-zip` -> `CreateZipFunction`

## 5. エンドポイント一覧
| Method | Path | 認証 | 用途 | Integration |
|---|---|---|---|---|
| POST | `/auth/login` | Public | ログイン | `LoginIntegration` |
| GET | `/sensors` | JWT | センサー一覧取得 | `SensorsIntegration` |
| POST | `/sensors` | JWT | センサー新規作成 | `SensorsIntegration` |
| POST | `/sensors/search` | JWT | センサー条件検索 | `SensorsIntegration` |
| GET | `/sensors/masters` | JWT | 工場/エリア/ラインのマスタ取得 | `SensorsIntegration` |
| PUT | `/sensors/{sensorId}` | JWT | センサー更新 | `SensorsIntegration` |
| DELETE | `/sensors/{sensorId}` | JWT | センサー削除 | `SensorsIntegration` |
| GET | `/files` | JWT | ダウンロード対象ファイル一覧取得 | `FilesIndexIntegration` |
| GET | `/downloads/file` | JWT | 単体ファイルの署名付きURL取得（`fileId`指定） | `CreateZipIntegration` |
| POST | `/downloads/create-zip` | JWT | 選択ファイルの ZIP 作成 | `CreateZipIntegration` |

補足:
- Web/Mobile を分けた最新ルート一覧は `docs/backend/api-route-list.md` を参照。

## 6. ログイン API 詳細 (`POST /auth/login`)
### 6.1 実装配置
- Lambda 本体: `backend/api/auth/login/lambda_function.py`
- 実装メモ: `backend/api/auth/login/README.md`

### 6.2 リクエスト仕様
- Method: `POST`
- Body(JSON):
  - `username: string`（必須）
  - `password: string`（必須）
- Method が `POST` 以外の場合は `405 METHOD_NOT_ALLOWED`

### 6.3 レスポンス仕様
- 正常 `200`
```json
{
  "access_token": "string",
  "id_token": "string",
  "expires_in": 3600,
  "token_type": "Bearer",
  "refresh_token": "string"
}
```
- 異常系共通
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "message"
  }
}
```
- ヘッダ:
  - `Content-Type: application/json; charset=utf-8`
  - `Cache-Control: no-store`

### 6.4 Challenge 応答
- Cognito `InitiateAuth` が `ChallengeName` を返した場合:
  - HTTP `409`
  - `error.code: CHALLENGE_REQUIRED`
  - `error.challenge`, `error.session` を返却

### 6.5 環境変数
- `USER_POOL_CLIENT_ID`（必須）
- `USER_POOL_CLIENT_SECRET`（任意）
- `USER_POOL_ID`（現実装では未使用）

### 6.6 主なエラーマッピング
| Cognito Error | HTTP | code |
|---|---:|---|
| `NotAuthorizedException` | 401 | `INVALID_CREDENTIALS` |
| `UserNotFoundException` | 401 | `INVALID_CREDENTIALS` |
| `UserNotConfirmedException` | 403 | `USER_NOT_CONFIRMED` |
| `PasswordResetRequiredException` | 403 | `PASSWORD_RESET_REQUIRED` |
| `TooManyRequestsException` | 429 | `TOO_MANY_REQUESTS` |
| `LimitExceededException` | 429 | `LIMIT_EXCEEDED` |
| `InvalidParameterException` | 400 | `INVALID_PARAMETER` |
| `InvalidPasswordException` | 400 | `INVALID_PASSWORD` |
| `ResourceNotFoundException` | 500 | `COGNITO_RESOURCE_NOT_FOUND` |
| その他 | 500 | `AUTH_ERROR` |

## 7. 補足
- 本一覧は API Gateway Route 定義を正とする。
- 追加・変更時は本書と画面設計書（`docs/frontend/screens/*.md`）を同時更新する。

## 8. ファイルDL API 詳細（`cfp-lambda-createzip-management`）
### 8.1 実装配置
- Lambda 本体: `backend/api/downloads/createzip/lambda_function.py`
- 実装メモ: `backend/api/downloads/createzip/README.md`

### 8.2 提供 API
- `GET /downloads/file?fileId=...`
  - `files.json` から `fileId` を解決し、単体ファイルの署名付き URL を返す。
- `POST /downloads/create-zip`
  - `items` を受け取り ZIP を生成して S3 に格納し、ZIP の署名付き URL を返す。

### 8.3 `GET /downloads/file` 仕様
- Query:
  - `fileId`（必須）
- 正常 `200`
```json
{
  "downloadUrl": "string",
  "key": "string",
  "fileName": "string",
  "expiresIn": 900
}
```

### 8.4 `POST /downloads/create-zip` 仕様
- Body(JSON):
```json
{
  "items": [
    { "fileId": "f001" }
  ]
}
```
- `items[].fileId` を推奨（互換で `path/name` 指定も受理）。
- `items` は 1 件以上、最大 `MAX_ITEMS` 件。
- 正常 `200`
```json
{
  "downloadUrl": "string",
  "zipKey": "tmp-download/cfp-sensordata-20260219010101.zip",
  "expiresIn": 900
}
```

### 8.5 環境変数
- `SOURCE_BUCKET`（必須）
- `ZIP_BUCKET`（必須）
- `ZIP_PREFIX`（default: `tmp-download/`）
- `ZIP_URL_EXPIRES`（default: `900`）
- `MAX_ITEMS`（default: `200`）
- `SSE`（default: `AES256`）
- `FILES_INDEX_KEY`（default: `__index/files.json`）
- `ALLOWED_FILE_TYPES`（default: `csv`）

### 8.6 仕様補足
- `files.json`（`FILES_INDEX_KEY`）から `fileId -> S3 key/name` を解決する。
- ZIP 内ファイル名が重複した場合は `(2)`, `(3)` を付与して重複回避する。
- レスポンスボディは JSON だが、現実装の `Content-Type` は `text/csv`。

## 9. files index API 詳細（`GET /files`）
### 9.1 実装配置
- Lambda 本体: `backend/api/files/index/lambda_function.py`
- 実装メモ: `backend/api/files/index/README.md`

### 9.2 リクエスト仕様
- Method: `GET`
- Method が `GET` 以外の場合は `405 METHOD_NOT_ALLOWED`

### 9.3 レスポンス仕様
- 正常 `200`
```json
{
  "generatedAt": "2026-02-19T00:00:00Z",
  "items": []
}
```
- `files.json` に `items` が無い場合は空配列を補完。
- `generatedAt` が無い場合は Lambda 側で UTC 現在時刻を補完。

### 9.4 環境変数
- `TARGET_BUCKET`（必須）
- `INDEX_KEY`（default: `__index/files.json`）

### 9.5 主なエラー
- `404 INDEX_NOT_FOUND`
- `403 ACCESS_DENIED`
- `500 MISSING_ENV`
- `500 INDEX_INVALID_JSON`
- `500 INDEX_INVALID`
- `500 S3_ERROR`

## 10. センサー管理 API 詳細（現行実装: `cfp-lambda-sensors-management`）
### 10.1 実装配置
- Lambda 本体: `backend/api/sensors/management/lambda_function.py`
- 実装メモ: `backend/api/sensors/management/README.md`

### 10.2 対応ルート
- `GET /sensors/masters`
- `GET /sensors`
- `POST /sensors`
- `POST /sensors/search`
- `PUT /sensors/{sensorId}`
- `DELETE /sensors/{sensorId}`
- `OPTIONS`（CORS preflight）

### 10.3 仕様ポイント
- `GET /sensors`
  - 初期表示で Scan しない方針で、常に空一覧を返す。
- `POST /sensors/search`
  - `facilityId` 必須。
  - `areaId`, `lineId`, `sensorId`, `equipmentName` は任意。
  - `lineId` 指定時は `areaId` も必須。
  - `sensorsectionId = 0`（root）に絞って検索。
- `POST /sensors`
  - `facilityId`, `areaId`, `lineId` 必須として扱う。
  - `sensorId` は実装コメント上は必須想定だが、現在のバリデーションでは必須チェックされない。
- `PUT /sensors/{sensorId}`
  - `facilityId` が query か body に必須（GSIなし前提）。
  - 更新可能: `areaId`, `lineId`, `deviceName`, `equipmentName`, `description`, `isActive`, `modelId`, `sensorCode`
- `DELETE /sensors/{sensorId}`
  - `facilityId` が query か body に必須（GSIなし前提）。
  - 同一 `facilitySensorId` 配下（本体+計測点）を batch delete。

### 10.4 マスタ取得
- `GET /sensors/masters` は以下を返す:
```json
{
  "facilities": [],
  "areas": [],
  "lines": []
}
```
- `LINE_TABLE` の `facilityId-areaId` から `facilityId`, `areaId` を補完する実装。

### 10.5 CORS
- `Access-Control-Allow-Origin` / `Headers` / `Methods` を環境変数で制御。

### 10.6 環境変数
- `SENSORS_TABLE_NAME`（default: `cfp-dynamodb-sensors-master-v2`）
- `FACILITY_TABLE_NAME`（default: `cfp-dynamodb-facility-master`）
- `AREA_TABLE_NAME`（default: `cfp-dynamodb-area-master`）
- `LINE_TABLE_NAME`（default: `cfp-dynamodb-line-master`）
- `STAGE_PREFIX`（任意、path正規化用）
- `ALLOW_ORIGIN`（default: `*`）
- `ALLOW_HEADERS`（default: `authorization,content-type`）
- `ALLOW_METHODS`（default: `OPTIONS,GET,POST,PUT,DELETE`）

## 11. センサー Current テーブル再設計（採用方針）
### 11.1 方針
- 1センサーを1行で管理する（回路A/B/C/Dは同一行の `circuits` Map に保持）。
- A-B / C-D の相関制約は保存時にサーバー側で同時検証する。
- Current は最新値を保持し、`effectiveFrom` で有効開始時刻を管理する。
- 計画切替時の直前一覧は DynamoDB history に保存する。
- 期間中の細かい変更履歴は S3（Parquet）へ出力する。

### 11.2 テーブル
- Current: `cfp-ddb-sensor-setting-current`
  - PK: `facilityId`
  - SK: `facilitySensorId`（`{facilityId}#{sensorId}`）
- History: `cfp-ddb-sensor-setting-history`
  - PK: `facilityId`
  - SK: `historyKey`（`REL#{releaseId}#AT#{switchedAt}#SENSOR#{facilitySensorId}`）

### 11.3 主要属性（Current）
- 基本: `facilityId`, `facilityName`, `areaId`, `areaName`, `lineId`, `lineName`, `sensorId`, `modelId`, `sensorCode`, `deviceName`, `measurementMode`, `frequency`, `isActive`
- 回路: `circuits.A/B/C/D`  
  - `target`, `phaseSelectEnabled`, `powerPhase`, `powerFactor`, `ctConnection`, `equipmentId`, `equipmentName`
- 監査/制御: `effectiveFrom`, `releaseId`, `version`, `schemaVersion`, `updatedAt`, `updatedBy`, `source`

### 11.4 設定変更時の履歴ルール
- APIはアプリ反映時刻 `appliedAt` を受ける。
- current 更新時:
  1. 旧currentを取得（`old.effectiveFrom`）
  2. 旧設定の有効期間を `old.effectiveFrom ~ appliedAt` として履歴イベント化
  3. 新設定を `effectiveFrom=appliedAt` で current 保存
  4. 履歴イベントを S3（Parquet）へ非同期出力
- 計画切替時:
  - 切替直前current一覧を `sensor-setting-history` へ保存

### 11.5 APIへの影響
- スマホ向けエクスポート API `POST /v1/sensor-configs/current/export` は新Currentテーブルを参照する。
- CSVは 1センサー1行で出力し、回路A-Dは列展開する。
- 詳細設計は以下を参照:
  - `docs/backend/dynamodb-table-design.md`
  - `docs/backend/mobile-data-retrieval-api.md`

## 12. モバイルデータ取得 API（新設計）
### 12.1 対象ルート
- `GET /v1/facilities`
- `POST /v1/sensor-configs/current/export`

### 12.2 用途
- 工場一覧取得
- 工場指定の Current 設定CSV取得（PreSigned URL）

### 12.3 参照ドキュメント
- 文章仕様: `docs/backend/mobile-data-retrieval-api.md`
- OpenAPI: `docs/backend/mobile-data-retrieval-openapi.yaml`
- 期間版管理/反映履歴の提案: `docs/backend/master-versioning-proposal.md`

## 13. 期間版管理 API（追加予定）
### 13.1 Lambda
- `backend/api/releases/management/lambda_function.py`

### 13.2 想定ルート
- `GET /v1/releases?facilityId=...`
- `POST /v1/releases`
- `POST /v1/releases/{releaseId}/mobile-applied`
- `POST /v1/sensors/{sensorId}/applied`（または既存更新APIへ `appliedAt` を追加）

### 13.3 目的
- `cloudConfiguredAt` と `mobileAppliedAt` を同一 release レコードで管理する。
- 先行 PLANNED 版を最大2件までに制御する。
- センサー変更時に `appliedAt` を起点とした `effectiveFrom/effectiveTo` 履歴を作る。
