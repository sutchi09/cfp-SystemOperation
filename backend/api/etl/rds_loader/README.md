# RDS Loader Lambda

## 目的
ETL出力CSVをS3から読み込み、RDS(MySQL)へ1時間ごとに取り込む。

## 実行想定
- EventBridge スケジュール: 毎時 `xx:05`
- 取り込み対象: 前時間のウィンドウ
  - 例: `11:05` 起動 -> `10:00:00` 以上 `11:00:00` 未満 (S3 LastModified)

### テスト日時指定（手動実行用）
- Lambda の event に以下を渡すと、現在時刻の代わりに使用する:
```json
{
  "forceNowUtc": "2026-02-13T11:05:00Z"
}
```
- 実装位置:
  - `backend/api/etl/rds_loader/lambda_function.py` の `lambda_handler` 冒頭
  - コメント `# [TEST OVERRIDE - BEGIN]` 〜 `# [TEST OVERRIDE - END]`
- 実運用で無効化したい場合は、このブロックをコメントアウトする。

## 未処理管理（台帳）
- S3上の ledger JSON で管理
- 台帳が無い場合は自動作成
- `key + etag + status(DONE/FAILED/PROCESSING)` を保持

## 環境変数
- `S3_BUCKET` (必須)
- `S3_PREFIX` (任意, 例: `test-dev/`)
- `LEDGER_BUCKET` (任意, default=`S3_BUCKET`)
- `LEDGER_KEY` (任意, default=`__index/rds-loader-ledger.json`)

- `DB_SECRET_ID` (必須, Secrets ManagerのシークレットID/ARN)
- `DB_HOST` (必須)
- `DB_PORT` (default=`3306`)
- `DB_TABLE` (default=`sensor_history`)
- `DB_CONNECT_TIMEOUT_SEC` (default=`10`)

- `TIMEZONE` (default=`Asia/Tokyo`)
- `MAX_FILES_PER_RUN` (default=`200`)
- `LOG_LEVEL` (default=`INFO`)

## 依存
- `pymysql` を Lambda に同梱（Layer など）すること
- Lambda実行ロールに `secretsmanager:GetSecretValue` 権限を付与すること

### Secrets Manager 想定JSON
```json
{
  "username": "app_user",
  "password": "xxxxx",
  "dbname": "your_database"
}
```
※ `dbname` の代わりに `database` でも可

## 注意
- 現在のCSVはヘッダー行ありを前提
- 未知のヘッダー列は無視される
- PK重複時は `ON DUPLICATE KEY UPDATE` で更新

## 入力ファイル名規則
- 取り込み対象CSVのファイル名は以下を前提:
  - `{sensorModel}_{sensorId}_{YYYYMMDDhh}_{YYYYMMDDhh}_{datacycle}.csv`
- `sensorModel` は必須
- 2つの `YYYYMMDDhh` は形式検証のみ（RDSへ保存はしない）
- `record_cycle` には末尾の `{datacycle}` をそのまま格納
