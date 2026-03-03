# センサーデータDL画面設計書

## 1. 対象
- 画面コンポーネント: `frontend/src/pages/SensorDataDownload/SensorDataDownloadPage.tsx`
- スタイル: `frontend/src/pages/SensorDataDownload/sensor-data-download.css`
- ルート: `/app/sensor-data`

## 2. 画面概要
- ファイル一覧を取得し、条件で絞り込んだうえでダウンロードする画面。
- 1件選択時は単体ダウンロード、複数選択時はZIP一括ダウンロードを行う。

## 3. UI要素
- 絞り込み条件
  - 工場名
  - センサーID
  - サイクル
  - 開始（`YYYYMMDDhh`）
  - 終了（`YYYYMMDDhh`）
- 操作ボタン
  - 適用
  - クリア
  - 全選択
  - 全解除
  - 選択したファイルをDL
- 一覧
  - チェックボックス
  - 工場名
  - センサーID
  - 機器名称（固定 `-`）
  - ファイル名

## 4. 状態管理
- フィルタ
  - `filters`
  - `draft`
- 一覧/選択
  - `index`
  - `selectedKeys`
  - `lastFetchedAt`
- 処理状態
  - `loadingIndex`, `indexError`
  - `zipLoading`, `zipError`
  - `singleLoading`, `singleError`
- 自動更新タイマー
  - `timerRef`

## 5. 処理フロー
1. 初回表示時に `fetchIndex` で一覧取得。
2. 10分周期で一覧を再取得。
3. `draft` 入力内容を `applyFilters` で `filters` に反映。
4. フィルタ済み一覧からダウンロード対象を選択。
5. ダウンロード実行。
  - 選択1件: `downloadSingle` -> `GET /downloads/file?fileId=...`
  - 選択2件以上: `onDownload` -> `createZip`

## 5.1 処理フロー図（Mermaid）
```mermaid
flowchart TD
  A["画面表示"] --> B["fetchIndex()"]
  B --> C["listFiles()"]
  C --> D["一覧表示"]
  D --> E["検索条件入力(draft)"]
  E --> F["applyFilters()"]
  F --> G["filtered一覧表示"]
  G --> H["行選択"]
  H --> I["ダウンロード押下(onDownload)"]
  I --> J{選択件数}
  J -->|0件| K["アラート表示"]
  J -->|1件| L["downloadSingle()"]
  L --> M["getFileDownloadUrl() /downloads/file"]
  M --> N["単体DL開始"]
  J -->|2件以上| O["createZip()"]
  O --> P{レスポンス}
  P -->|downloadUrl| Q["ZIP DL開始"]
  P -->|jobId| R["ジョブ開始通知"]
```

## 6. 利用API/ライブラリ
- `GET /files`（JWT）
- `GET /downloads/file`（JWT, fileId指定）
- `POST /downloads/create-zip`（JWT）
- API クライアント実装: `frontend/src/lib/api.ts`

## 7. 関数一覧
- `yyyymmddNow()`
  - ZIP名用の日付文字列生成。
- `triggerDownloadUrl(downloadUrl, fileName?)`
  - ブラウザダウンロード実行。
- `formatJstDateTime(d)`
  - 表示用日時フォーマット。
- `parseFacilityNameFromPath(path)`
  - パスから工場名を抽出。
- `isYyyymmddhh(s)`
  - 10桁日時文字列の形式判定。
- `parseFileNameParts(name)`
  - ファイル名からセンサーID/開始終了/サイクルを分解。
- `rangeOverlaps(fileStart, fileEnd, from, to)`
  - 期間重なり判定。
- `SensorDataDownloadPage()`
  - 画面コンポーネント本体。
- `fetchIndex()`
  - 一覧取得。
- `toggleAll(checked)`
  - 表示中一覧の一括選択/解除。
- `applyFilters()`
  - 入力値検証 + フィルタ反映。
- `clearFilters()`
  - フィルタ初期化。
- `downloadSingle(fileId, fallbackName?)`
  - 単体ファイルダウンロード。
- `onDownload()`
  - 単体/ZIP分岐を含むダウンロード実行。

## 8. バリデーション/制約
- `from`, `to` は `YYYYMMDDhh`（10桁）を要求。
- `from > to` の場合は値を入れ替えて適用。
- ファイル名規則を満たさない行は、期間指定時に除外する。
