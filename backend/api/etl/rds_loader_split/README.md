# rds_loader_split Lambda

ETL後CSVをS3から読み取り、RDSの6分割テーブルへ投入するLambdaです。

## 対象テーブル
- `cfp_sensor_data_circuit_a`
- `cfp_sensor_data_circuit_b`
- `cfp_sensor_data_circuit_ab`
- `cfp_sensor_data_circuit_c`
- `cfp_sensor_data_circuit_d`
- `cfp_sensor_data_circuit_cd`

## 動作概要
- EventBridgeで毎時 `xx:05` 起動想定
- 前1時間のS3更新ファイルを対象に処理
- 台帳（ledger）で未処理/再処理判定
- 1ファイルについて6テーブルすべて投入成功時に `DONE`

## 必須環境変数
- `S3_BUCKET`
- `DB_SECRET_ID`（Secrets Manager: `username`, `password`, `dbname|database`）
- `DB_HOST`

## 任意環境変数
- `S3_PREFIX`（default: `""`）
- `LEDGER_BUCKET`（default: `S3_BUCKET`）
- `LEDGER_KEY`（default: `__index/rds-loader-split-ledger.json`）
- `DB_PORT`（default: `3306`）
- `DB_CONNECT_TIMEOUT_SEC`（default: `10`）
- `TIMEZONE`（default: `Asia/Tokyo`）
- `MAX_FILES_PER_RUN`（default: `200`）
- `LOG_LEVEL`（default: `INFO`）

テーブル名を変える場合:
- `DB_TABLE_A`
- `DB_TABLE_B`
- `DB_TABLE_AB`
- `DB_TABLE_C`
- `DB_TABLE_D`
- `DB_TABLE_CD`

## テスト実行
手動実行時にイベントへ `forceNowUtc` を渡すと、指定時刻基準で前1時間窓を処理します。

例:
```json
{
  "forceNowUtc": "2026-02-13T05:05:00Z"
}
```
