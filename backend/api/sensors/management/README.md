# Sensors Management Lambda (`cfp-lambda-sensors-management`)

## 1. 対象
- 実装: `backend/api/sensors/management/lambda_function.py`
- 役割:
  - `GET /sensors/masters`
  - `GET /sensors`
  - `POST /sensors`
  - `POST /sensors/search`
  - `PUT /sensors/{sensorId}`
  - `DELETE /sensors/{sensorId}`

## 2. 環境変数
- `SENSORS_TABLE_NAME` (default: `cfp-dynamodb-sensors-master-v2`)
- `FACILITY_TABLE_NAME` (default: `cfp-dynamodb-facility-master`)
- `AREA_TABLE_NAME` (default: `cfp-dynamodb-area-master`)
- `LINE_TABLE_NAME` (default: `cfp-dynamodb-line-master`)
- `STAGE_PREFIX` (任意)
- `ALLOW_ORIGIN` / `ALLOW_HEADERS` / `ALLOW_METHODS` (CORS)

## 3. 仕様要点
- `GET /sensors`: 初期表示用に空配列を返す（検索は `POST /sensors/search`）。
- `POST /sensors/search`: `facilityId` 必須、`areaId` / `lineId` は任意。
- `PUT` / `DELETE /sensors/{sensorId}`: `facilityId` が query/body で必須（GSIなし前提）。
- `GET /sensors/masters`: 工場/エリア/ラインを全件返却。
- `OPTIONS`: CORS preflight に `204` で応答。

## 4. 注意事項
- 作成APIの必須チェックは `facilityId, areaId, lineId` で、`sensorId` は必須判定されていない実装。
- `GET /sensors/{sensorId}` はコード上は実装済みだが、API Gateway Route 未定義時は外部公開されない。
- 検索は `Scan + FilterExpression` 方式のため、データ増加時は性能に注意。
