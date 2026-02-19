# センサー設定管理画面設計書

## 1. 対象
- 画面コンポーネント: `frontend/src/pages/SensorManager/SensorManagerPage.tsx`
- スタイル: `frontend/src/pages/SensorManager/sensor-manager.css`
- ルート: `/app/sensors`

## 2. 画面概要
- センサー設定の検索・一覧表示・新規登録・編集・削除を行う画面。
- 一覧CSV出力とCSV一括登録をサポートする。
- 編集はモーダル内で回路A/B/C/Dまで設定する。

## 3. UI要素
- 検索条件
  - 工場名、エリア名、ライン名（datalist）
  - sensorId
  - 機器名称
- 一覧操作
  - 再検索
  - クリア
  - CSV出力
  - CSV一括登録
  - 新規登録
- 一覧テーブル
  - 基本属性 + 測定方式 + 周波数 + 更新日時 + 操作（編集/削除）
- モーダル
  - 基本情報（工場/エリア/ライン/型番/sensorId/機器名称）
  - 測定方式、周波数
  - 回路A/B設定
  - 回路C/D設定

## 4. 状態管理
- マスタ情報
  - `facilities`, `areas`, `lines`, `mastersLoaded`
- 検索条件
  - `qFacilityName`, `qAreaName`, `qLineName`, `qSensorId`, `qDeviceName`
- 一覧
  - `rows`
  - `filteredRows`（メモ化）
- モーダル
  - 開閉/編集対象
  - 基本情報入力状態
  - 回路設定状態（A/B/C/D）
  - エラー表示（`abError`, `cdError`）

## 5. 処理フロー
1. 画面初期表示でマスタ情報を取得し、候補リストを構築。
2. 検索条件入力後、`onSearch` で一覧を取得。
3. 新規登録/編集でモーダルを開く。
4. 保存時に必須入力・力率を検証し、登録または更新APIを実行。
5. 削除時は確認後に削除APIを実行し、再検索で一覧を更新。
6. CSV出力は表示中一覧をエクスポート。
7. CSV一括登録は指定ヘッダーCSVを検証し、行単位で更新APIを実行。

## 5.1 処理フロー図（Mermaid）
```mermaid
flowchart TD
  A["画面表示"] --> B["fetchMastersDummy()"]
  B --> C["fetchMastersApi() /sensors/masters"]
  C --> D["候補マスタ表示"]
  D --> E["検索条件入力"]
  E --> F["onSearch()"]
  F --> G["searchSensorsApi() /sensors/search"]
  G --> H["一覧表示"]

  H --> I["新規登録 openNew()"]
  H --> J["編集 openEdit(row)"]
  I --> K["モーダル入力"]
  J --> K
  K --> L["onSave()"]
  L --> M{editing有無}
  M -->|新規| N["createSensorApi() POST /sensors"]
  M -->|編集| O["updateSensorApi() PUT /sensors/{id}"]
  N --> P["onSearch()で再取得"]
  O --> P

  H --> Q["削除 onDelete(row)"]
  Q --> R["deleteSensorApi() DELETE /sensors/{id}"]
  R --> P

  H --> S["CSV出力 onExportCsv()"]
  H --> T["CSV一括登録 handleBulkFile()"]
  T --> U["ヘッダー検証/行検証"]
  U --> V["updateSensorApi() を行単位実行"]
  V --> P
```

## 6. 関数一覧
### 6.1 ユーティリティ関数
- `nowLike()`
- `clampPF(n)`
- `makeDefaultCircuit(target)`
- `toCsv(rows)`
- `downloadText(filename, content)`

### 6.2 API関連関数（画面内定義）
- `getAuthToken()`
- `buildUrl(path)`
- `apiGet(path)`
- `apiPost(path, body)`
- `apiPut(path, body)`
- `apiDelete(path)`
- `parseIdsFromResourceId(resourceId)`
- `normalizeMasters(resp)`
- `isoToLike(s?)`
- `apiToRow(it)`
- `rowToApi(r)`
- `fetchMastersApi()`
- `searchSensorsApi(params)`
- `createSensorApi(item)`
- `updateSensorApi(item)`
- `deleteSensorApi(sensorId)`
- `fetchMastersDummy()`

### 6.3 利用エンドポイント（API Gateway Route 基準）
- `GET /sensors`（JWT）
- `POST /sensors`（JWT）
- `POST /sensors/search`（JWT）
- `GET /sensors/masters`（JWT）
- `PUT /sensors/{sensorId}`（JWT）
- `DELETE /sensors/{sensorId}`（JWT）

### 6.4 CSV関連関数
- `parseCsvLoose(text)`
- `ensureBulkHeader(header)`
- `csvRowToSensorRow(row)`
- `validateRowForBulk(r)`

### 6.5 画面コンポーネント/イベント関数
- `SensorManagerPage()`
- `onBulkClick()`
- `handleBulkFile(file)`
- `onBulkFileChange(e)`
- `onClear()`
- `onSearch()`
- `onExportCsv()`
- `openNew()`
- `openEdit(row)`
- `resolveMasterIdsOrFallback()`
- `onSave()`
- `onDelete(row)`
- `CircuitPairBlock(props)`

## 7. バリデーション/制約
- 保存時必須
  - 工場名
  - エリア名
  - ライン名
  - 型番
  - センサーID
  - 機器名称
- 力率制約
  - `0-100` の整数
- 回路依存
  - 三相3線/単相3線は右側回路の電源相/CTを左側へ追従。
  - 単相2線は右側回路の電源相/CTを選択可能。
- CSV一括登録
  - ヘッダー完全一致を必須とする。

## 8. 実装上の注意
- 本画面は `frontend/src/lib/api.ts` と別に、画面内でAPI呼び出し関数を定義している。
- トークン参照キーの扱いは、他画面の `authTokens` 管理と差異があるため、将来統一が必要。
- バックエンド（`cfp-lambda-sensors-management`）は `POST /sensors/search` で `facilityId` 必須仕様。
- 同Lambdaは `PUT/DELETE /sensors/{sensorId}` 実行時に `facilityId`（query または body）必須仕様。
