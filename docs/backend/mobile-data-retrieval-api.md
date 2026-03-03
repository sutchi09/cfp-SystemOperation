# モバイル向け データ取得 API 仕様書

## 1. 目的
本仕様は、スマホアプリがクラウドからセンサー設定データを取得するための API を定義する。  
主用途は以下:
- 工場一覧を取得して選択肢を表示する
- 選択工場の Current センサー設定を CSV で取得する（PreSigned URL 方式）

## 2. 前提
- API Gateway: モバイル専用 Gateway（Web用とは分離）
- 認証: Cognito JWT Authorizer（`Authorization: Bearer <access_token|id_token>`）
- データソース:
  - 組織 Current: `cfp-ddb-org-current`
  - センサー Current: `cfp-ddb-sensor-setting-current`
- スキーマ版管理: 各レコードに `schemaVersion` を保持

## 3. エンドポイント一覧
| No | Method | Path | 認証 | 用途 |
|---|---|---|---|---|
| 1 | GET | `/v1/facilities` | JWT | アプリ表示用の工場一覧取得 |
| 2 | POST | `/v1/sensor-configs/current/export` | JWT | 工場指定で Current 設定CSVを生成し、PreSigned URL を返却 |

## 4. API詳細
### 4.1 `GET /v1/facilities`
#### 4.1.1 概要
- アプリ初期画面の工場選択候補を返す。

#### 4.1.2 Query
- `activeOnly` (optional, bool, default: `true`)

#### 4.1.3 正常レスポンス `200`
```json
{
  "items": [
    {
      "facilityId": "matsuo_1",
      "facilityName": "松尾第一工場",
      "schemaVersion": 1,
      "updatedAt": "2026-02-19T12:00:00Z"
    }
  ],
  "count": 1
}
```

### 4.2 `POST /v1/sensor-configs/current/export`
#### 4.2.1 概要
- 指定工場の Current センサー設定を CSV 化し、S3 に保存して PreSigned URL を返す。
- 同期応答 `200` のみを返す。

#### 4.2.2 Request Body
- `facilityId` (required)
- `fileType` (optional, default: `csv`, 現時点は `csv` 固定)
- `locale` (optional, default: `ja-JP`)
- `timeZone` (optional, default: `Asia/Tokyo`)

```json
{
  "facilityId": "matsuo_1",
  "fileType": "csv",
  "locale": "ja-JP",
  "timeZone": "Asia/Tokyo"
}
```

#### 4.2.3 正常レスポンス（同期）`200`
```json
{
  "downloadUrl": "https://...presigned...",
  "expiresIn": 900,
  "fileName": "sensor-current-matsuo_1-20260219T120000Z.csv",
  "recordCount": 128,
  "generatedAt": "2026-02-19T12:00:00Z",
  "requestId": "f4c8a7e2-0c50-4f6f-8a69-1bdf9d12f512"
}
```

## 5. 共通エラー仕様
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "error message"
  }
}
```

主要ステータス:
- `400 VALIDATION_ERROR`
- `401 UNAUTHORIZED`
- `403 FORBIDDEN`
- `404 FACILITY_NOT_FOUND`
- `429 TOO_MANY_REQUESTS`
- `500 INTERNAL_ERROR`

## 6. CSV仕様
### 6.1 エンコード/改行
- UTF-8（BOMなし）
- LF

### 6.2 ヘッダ
```text
facilityId,facilityName,areaId,areaName,lineId,lineName,facilitySensorId,sensorId,modelId,sensorCode,deviceName,measurementMode,frequency,isActive,circuitA_target,circuitA_phaseSelectEnabled,circuitA_powerPhase,circuitA_powerFactor,circuitA_ctConnection,circuitA_equipmentId,circuitA_equipmentName,circuitB_target,circuitB_phaseSelectEnabled,circuitB_powerPhase,circuitB_powerFactor,circuitB_ctConnection,circuitB_equipmentId,circuitB_equipmentName,circuitC_target,circuitC_phaseSelectEnabled,circuitC_powerPhase,circuitC_powerFactor,circuitC_ctConnection,circuitC_equipmentId,circuitC_equipmentName,circuitD_target,circuitD_phaseSelectEnabled,circuitD_powerPhase,circuitD_powerFactor,circuitD_ctConnection,circuitD_equipmentId,circuitD_equipmentName,validFrom,updatedAt,updatedBy,source,releaseId,version,schemaVersion
```

### 6.3 ソート順
- `facilitySensorId` 昇順

### 6.4 CSVヘッダー定義（値条件・備考）
| CSVヘッダー一覧 | 値条件 | 備考 |
|---|---|---|
| `facilityId` | 文字列（必須） | 工場ID |
| `facilityName` | 文字列 | 工場名 |
| `areaId` | 文字列 | エリアID（現在はフロアID相当を格納する場合あり） |
| `areaName` | 文字列 | エリア名（現在はフロア名相当を格納する場合あり） |
| `lineId` | 文字列 | ラインID |
| `lineName` | 文字列 | ライン名 |
| `facilitySensorId` | 文字列（`{facilityId}#{sensorId}` 形式） | 工場内センサー一意キー |
| `sensorId` | 文字列（必須） | センサーID |
| `modelId` | 文字列 | 型番（`sensorModel` と同義で扱う） |
| `sensorCode` | 文字列 | センサーコード |
| `deviceName` | 文字列 | 機器名/設置対象の表示名 |
| `measurementMode` | `SIMPLE` / `DETAIL` | 測定方式 |
| `frequency` | `50Hz` / `60Hz` | 周波数 |
| `isActive` | `true` / `false` | 有効フラグ |
| `circuitA_target` | `THREE_PHASE_3WIRE` / `SINGLE_PHASE_3WIRE` / `SINGLE_PHASE_2WIRE` | 回路Aの計測対象 |
| `circuitA_phaseSelectEnabled` | `true` / `false` | 回路Aの相選択可否 |
| `circuitA_powerPhase` | `RS_200V` / `RS_100V` / `RN_100V` / `LN_200V` / `LN_100V` | 回路Aの電源相 |
| `circuitA_powerFactor` | 整数 `0`〜`100` | 回路Aの力率 |
| `circuitA_ctConnection` | `NONE` / `50A` / `100A` / `200A` / `400A` / `600A` | 回路AのCT接続 |
| `circuitA_equipmentId` | 文字列 | 回路Aの設備ID |
| `circuitA_equipmentName` | 文字列 | 回路Aの設置場所名 |
| `circuitB_target` | `THREE_PHASE_3WIRE` / `SINGLE_PHASE_3WIRE` / `SINGLE_PHASE_2WIRE` | 回路Bの計測対象 |
| `circuitB_phaseSelectEnabled` | `true` / `false` | 回路Bの相選択可否 |
| `circuitB_powerPhase` | `RS_200V` / `RS_100V` / `RN_100V` / `LN_200V` / `LN_100V` | 回路Bの電源相 |
| `circuitB_powerFactor` | 整数 `0`〜`100` | 回路Bの力率 |
| `circuitB_ctConnection` | `NONE` / `50A` / `100A` / `200A` / `400A` / `600A` | 回路BのCT接続 |
| `circuitB_equipmentId` | 文字列 | 回路Bの設備ID |
| `circuitB_equipmentName` | 文字列 | 回路Bの設置場所名 |
| `circuitC_target` | `THREE_PHASE_3WIRE` / `SINGLE_PHASE_3WIRE` / `SINGLE_PHASE_2WIRE` | 回路Cの計測対象 |
| `circuitC_phaseSelectEnabled` | `true` / `false` | 回路Cの相選択可否 |
| `circuitC_powerPhase` | `RS_200V` / `RS_100V` / `RN_100V` / `LN_200V` / `LN_100V` | 回路Cの電源相 |
| `circuitC_powerFactor` | 整数 `0`〜`100` | 回路Cの力率 |
| `circuitC_ctConnection` | `NONE` / `50A` / `100A` / `200A` / `400A` / `600A` | 回路CのCT接続 |
| `circuitC_equipmentId` | 文字列 | 回路Cの設備ID |
| `circuitC_equipmentName` | 文字列 | 回路Cの設置場所名 |
| `circuitD_target` | `THREE_PHASE_3WIRE` / `SINGLE_PHASE_3WIRE` / `SINGLE_PHASE_2WIRE` | 回路Dの計測対象 |
| `circuitD_phaseSelectEnabled` | `true` / `false` | 回路Dの相選択可否 |
| `circuitD_powerPhase` | `RS_200V` / `RS_100V` / `RN_100V` / `LN_200V` / `LN_100V` | 回路Dの電源相 |
| `circuitD_powerFactor` | 整数 `0`〜`100` | 回路Dの力率 |
| `circuitD_ctConnection` | `NONE` / `50A` / `100A` / `200A` / `400A` / `600A` | 回路DのCT接続 |
| `circuitD_equipmentId` | 文字列 | 回路Dの設備ID |
| `circuitD_equipmentName` | 文字列 | 回路Dの設置場所名 |
| `validFrom` | ISO8601日時（例: `2026-02-26T00:00:00Z`） | 設定有効開始日時 |
| `updatedAt` | ISO8601日時 | 更新日時 |
| `updatedBy` | 文字列 | 更新者 |
| `source` | 文字列（通常: `web` / `mobile`） | 更新ソース |
| `releaseId` | 文字列 | リリース識別子 |
| `version` | 数値（整数） | 楽観ロック用バージョン |
| `schemaVersion` | 数値（整数、現行 `1`） | レコードスキーマ版 |

## 7. 非機能要件
- URL有効期限: 900秒（15分）
- 監査ログ: `requestId`, `facilityId`, `principal`, `recordCount`, `status`
- レート制限: API Gateway Usage Plan / WAF で制御
- 可用性: 1000件程度の出力を同期処理で完了できる実装・タイムアウト設定とする

## 8. セキュリティ要件
- すべてJWT必須（モバイル専用Authorizer）
- 署名URLは短期有効 + HTTPS のみ
- `facilityId` アクセス権限チェック（token claim と照合可能なら必須）

## 9. 実装メモ
- 本仕様のテーブル詳細は `docs/backend/dynamodb-table-design.md` を参照。
- export API は `cfp-ddb-sensor-setting-current` の `Query(PK=facilityId)` を前提に実装する。
