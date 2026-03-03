# history archive batch

## 実装
- `backend/batch/history_archive/lambda_function.py`

## 目的
- release/items 変更イベントを SQS 経由で受け取り、S3 に Parquet 保管する。

## 前提
- Lambda Layer で `pyarrow` を提供すること。

## 入力
- SQS event（`Records[].body` に JSON）

## 出力
- `s3://{ARCHIVE_BUCKET}/{ARCHIVE_PREFIX}/year=YYYY/month=MM/day=DD/*.parquet`

