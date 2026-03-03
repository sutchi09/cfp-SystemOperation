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
