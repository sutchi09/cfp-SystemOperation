# CreateZip Lambda (`cfp-lambda-createzip-management`)

## 1. 対象
- 実装: `backend/api/downloads/createzip/lambda_function.py`
- 役割:
  - 単体DL: `GET /downloads/file?fileId=...`
  - 複数DL: `POST /downloads/create-zip`（ZIP生成 + 署名URL返却）

## 2. ルーティング
- `GET /downloads/file`
- `POST /downloads/create-zip`
- 上記以外は `404 NOT_FOUND`

## 3. 環境変数
- `SOURCE_BUCKET` (必須)
- `ZIP_BUCKET` (必須)
- `ZIP_PREFIX` (任意, default: `tmp-download/`)
- `ZIP_URL_EXPIRES` (任意, default: `900`)
- `MAX_ITEMS` (任意, default: `200`)
- `SSE` (任意, default: `AES256`)
- `FILES_INDEX_KEY` (任意, default: `__index/files.json`)
- `ALLOWED_FILE_TYPES` (任意, default: `csv`)

## 4. 仕様概要
- files index (`files.json`) を読み込み、`fileId -> S3 key/name` を解決。
- 単体DLは対象ファイルの署名付きURLを返却。
- 複数DLは一時ZIPを作成して `ZIP_BUCKET` にアップロード後、ZIPの署名付きURLを返却。
- ZIP内ファイル名重複時は `(2)`, `(3)` を付与して衝突回避。

## 5. 主なエラー
- `400 BAD_REQUEST` / `VALIDATION_ERROR`
- `403 ACCESS_DENIED`
- `404 FILE_NOT_FOUND` / `FILEID_NOT_FOUND`
- `500 MISSING_ENV` / `INDEX_NOT_FOUND` / `INDEX_BROKEN` / `S3_ERROR` / `PRESIGN_ERROR` / `INTERNAL_ERROR`

## 6. 注意事項
- レスポンスは JSON だが `Content-Type` は `text/csv` を返す実装になっている。
- `POST /downloads/create-zip` は `items[].fileId` を推奨しつつ、互換で `path/name` 指定も許容する。
