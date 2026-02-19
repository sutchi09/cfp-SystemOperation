# Files Index Lambda (`GET /files`)

## 1. 対象
- 実装: `backend/api/files/index/lambda_function.py`
- 役割: S3 上の `files.json`（インデックス）を返却する

## 2. 入力
- HTTP Method: `GET`

## 3. 出力
- 正常系 `200`: `files.json` の内容（`items` が無ければ空配列を補完）
- 異常系: `error.code`, `error.message`

## 4. 環境変数
- `TARGET_BUCKET` (必須)
- `INDEX_KEY` (任意, default: `__index/files.json`)

## 5. 仕様補足
- `generatedAt` が無い場合は UTC 時刻を補完。
- Method が `GET` 以外の場合は `405 METHOD_NOT_ALLOWED`。

## 6. 主なエラー
- `404 INDEX_NOT_FOUND`
- `403 ACCESS_DENIED`
- `500 MISSING_ENV`
- `500 INDEX_INVALID_JSON`
- `500 INDEX_INVALID`
- `500 S3_ERROR`
- `500 INTERNAL_ERROR`
