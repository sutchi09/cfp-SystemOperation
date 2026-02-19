# モバイル向け Current 設定CSVエクスポート API 仕様書

## 1. 目的
本仕様は、スマホアプリから「工場を指定して、現在有効なセンサー設定をCSVで取得する」ための API を定義する。  
API は CSV 本体を直接返却せず、S3 に生成した CSV の PreSigned URL を返す。

## 2. 想定ユースケース
1. アプリユーザーが工場を選択する。
2. アプリがエクスポート API を呼び出す。
3. API が `Current` テーブルから対象工場の有効設定を抽出し CSV を生成する。
4. API は CSV のダウンロード URL（PreSigned URL）を返す。
5. アプリは返却 URL にアクセスして CSV を取得する。

## 3. Current テーブル設計（DynamoDB）
### 3.1 テーブル名（案）
- `cfp-ddb-sensor-setting-current`

### 3.2 キー設計
- PK: `facilityId` (S)
- SK: `facilitySensorId` (S)
  - 形式: `{facilityId}#{sensorId}`
  - 例: `matsuo_1#EM-B01T`

この設計により、`Query(PK=facilityId)` だけで工場配下の全センサー設定（1センサー1行）を取得できる。

### 3.3 主属性
- `facilityId` (S)
- `facilitySensorId` (S)
- `facilityName` (S)
- `areaId` (S)
- `areaName` (S)
- `lineId` (S)
- `lineName` (S)
- `sensorId` (S)
- `modelId` (S)
- `sensorCode` (S)
- `deviceName` (S)
- `description` (S)
- `isActive` (BOOL)
- `measurementMode` (S)
- `frequency` (S)
- `circuits` (M)
  - `A` / `B` / `C` / `D` を保持
  - 各回路属性: `target`, `phaseSelectEnabled`, `powerPhase`, `powerFactor`, `ctConnection`, `equipmentId`, `equipmentName`
- `validFrom` (S, ISO8601 UTC)
- `releaseId` (S)
- `version` (N)
- `schemaVersion` (N)
- `updatedAt` (S, ISO8601 UTC)
- `updatedBy` (S)
- `source` (S)  
  - 例: `web`, `mobile-sync`

### 3.4 GSI（推奨）
- `GSI1`（センサー単位参照）
  - PK: `facilityId`
  - SK: `sensorId`
- `GSI2`（更新時系列参照）
  - PK: `facilityId`
  - SK: `updatedAt`

### 3.5 運用ルール
- `Current` は常に「現在有効な最新値のみ」を保持する。
- 1つ前の値は別テーブル（例: `cfp-ddb-sensor-setting-prev`）に退避する。
- 全履歴は S3 スナップショットで管理し、`Current` には履歴を溜め込まない。
- 回路A-B、C-D の相関制約は保存時にサーバー側で検証する。
- 詳細は `docs/backend/dynamodb-table-design.md` を参照。

## 4. API 概要
- Method: `POST`
- Path: `/v1/sensor-configs/current/export`
- Auth: JWT（Cognito）
- Content-Type: `application/json`
- Response: `application/json`

## 5. リクエスト仕様
### 5.1 Header
- `Authorization: Bearer <JWT>`
- `Content-Type: application/json`

### 5.2 Body
- `facilityId` (string, required)
- `fileType` (string, optional, default: `csv`)
- `locale` (string, optional, default: `ja-JP`)
- `timeZone` (string, optional, default: `Asia/Tokyo`)

### 5.3 リクエスト例
```json
{
  "facilityId": "matsuo_1",
  "fileType": "csv",
  "locale": "ja-JP",
  "timeZone": "Asia/Tokyo"
}
```

## 6. レスポンス仕様
### 6.1 正常系（200）
- `downloadUrl`: string  
  - PreSigned URL
- `expiresIn`: integer  
  - 秒（例: `900`）
- `fileName`: string  
  - 例: `sensor-current-matsuo_1-20260219T120000Z.csv`
- `recordCount`: integer
- `generatedAt`: string (ISO8601 UTC)
- `requestId`: string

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

### 6.2 エラー系
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "エラーメッセージ"
  }
}
```

主要コード:
- `400 VALIDATION_ERROR`
- `401 UNAUTHORIZED`
- `403 FORBIDDEN`
- `404 FACILITY_NOT_FOUND`
- `429 TOO_MANY_REQUESTS`
- `500 INTERNAL_ERROR`

## 7. CSV 仕様
### 7.1 文字コード/改行
- UTF-8 (BOM なし)
- LF (`\n`)

### 7.2 ヘッダ
```text
facilityId,facilityName,areaId,areaName,lineId,lineName,facilitySensorId,sensorId,modelId,sensorCode,deviceName,measurementMode,frequency,isActive,circuitA_target,circuitA_phaseSelectEnabled,circuitA_powerPhase,circuitA_powerFactor,circuitA_ctConnection,circuitA_equipmentId,circuitA_equipmentName,circuitB_target,circuitB_phaseSelectEnabled,circuitB_powerPhase,circuitB_powerFactor,circuitB_ctConnection,circuitB_equipmentId,circuitB_equipmentName,circuitC_target,circuitC_phaseSelectEnabled,circuitC_powerPhase,circuitC_powerFactor,circuitC_ctConnection,circuitC_equipmentId,circuitC_equipmentName,circuitD_target,circuitD_phaseSelectEnabled,circuitD_powerPhase,circuitD_powerFactor,circuitD_ctConnection,circuitD_equipmentId,circuitD_equipmentName,validFrom,updatedAt,updatedBy,source,releaseId,version
```

### 7.3 並び順
1. `facilitySensorId` 昇順

## 8. バックエンド処理（参考）
1. `facilityId` バリデーション。
2. DynamoDB `Query(PK=facilityId)` で Current 全件取得。
3. CSV 生成。
4. S3 に `mobile-export/current/{facilityId}/{timestamp}/...csv` で保存。
5. S3 PreSigned URL（短期）を発行。
6. URL とメタ情報を返却。

## 9. 非機能要件
- URL 有効期限: 15分（`expiresIn=900`）を標準。
- 監査ログ: `requestId`, `facilityId`, `recordCount`, `principal` を記録。
- レート制限: 利用状況に応じて API Gateway で制限を適用。
- タイムアウト対策: 件数が多い工場は将来 `202 + jobId` 非同期化可能な設計を維持。

## 10. 互換・拡張
- 将来の JSON 出力追加時は `fileType=json` を拡張可能。
- CSV ヘッダ変更は後方互換を保つため `schemaVersion` の導入を推奨。
