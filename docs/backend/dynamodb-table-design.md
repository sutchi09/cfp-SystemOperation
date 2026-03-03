# DynamoDB テーブル設計（統合版）

## 1. テーブル一覧
| No | テーブル名 | 用途 | データ粒度 | PK / SK | 履歴方針 | 主な利用API |
|---|---|---|---|---|---|---|
| 1 | `cfp-ddb-org-current` | 工場/フロア/ラインの現在マスタ | 1エンティティ1行 | `PK=facilityId`, `SK=entityKey` | Currentのみ保持 | `/sensors/masters`, モバイル設定同期 |
| 2 | `cfp-ddb-org-history` | 工場/フロア/ラインの履歴 | 1エンティティ1版1行 | `PK=facilityId`, `SK=entityKey#validFrom` | SCD Type2（`validFrom/validTo`） | 監査、過去時点再現 |
| 3 | `cfp-ddb-sensor-setting-current` | センサー設定の現在値（回路A-D内包） | 1センサー1行 | `PK=facilityId`, `SK=facilitySensorId` | Currentのみ保持 | `/sensors/*`, `/v1/sensor-configs/current/export` |
| 4 | `cfp-ddb-sensor-setting-history` | 計画切替直前のスナップショット | 1センサー1行（切替世代） | `PK=facilityId`, `SK=historyKey` | 切替直前のみ（短期） | ロールバック、切替監査 |
| 5 | `cfp-ddb-release-meta` | 版管理メタ情報 | 1リリース1行 | `PK=facilityId`, `SK=releaseId` | 全リリース保持 | 設定反映ジョブ、監査 |
| 6 | `cfp-ddb-config-release-items` | 版配下の対象組合せ/設定参照 | 1対象1行 | `PK=facilityId`, `SK=releaseItemKey` | release単位で保持 | 版反映、差分確認 |

## 2. 全体方針
- 工場配下（工場/フロア/ライン）は 1テーブル（`org-current`）で階層管理する。
- センサー設定は相関制約（A-B、C-D）を守るため 1センサー1行で管理する。
- 履歴は用途で分離する。
  - 計画切替直前のスナップショット: DynamoDB（`sensor-setting-history`）
  - 期間中の細かい設定変更履歴: S3（Parquet）
- 変更処理は `TransactWriteItems` または `version` 楽観ロックで整合性を担保する。

## 3. `cfp-ddb-org-current`
### 3.1 目的
- 工場/フロア/ラインの「現在有効」な構造を管理する。

### 3.2 キー
- `PK = facilityId` (S)
- `SK = entityKey` (S)
  - 例:
    - `FACILITY#{facilityId}`
    - `FLOOR#{floorId}`
    - `LINE#{floorId}#{lineId}`

### 3.3 主属性
- `entityType` (`FACILITY|FLOOR|LINE`)
- `facilityId`, `facilityName`, `remark`
- `floorId`, `floorName`, `remark`
- `lineId`, `lineName`, `remark`
- `parentKey`
- `sortOrder`
- `isActive`
- `updatedAt`, `updatedBy`, `source`
- `releaseId`, `version`
- `schemaVersion` (N)

### 3.4 GSI（推奨）
- `GSI1`（タイプ別取得）
  - `PK=facilityId`
  - `SK=entityType#sortOrder#entityKey`

### 3.5 取得例
- 工場配下全件: `Query(PK=facilityId)`
- ライン一覧: `begins_with(SK, 'LINE#')` または `GSI1` で `entityType=LINE`

## 4. `cfp-ddb-org-history`
### 4.1 目的
- 工場/フロア/ライン構造の履歴保持（SCD Type2）。

### 4.2 キー
- `PK = facilityId` (S)
- `SK = entityKey#validFrom` (S)

### 4.3 主属性
- `entityType`, `entityKey`
- `payload`（当時の定義）
- `validFrom`, `validTo`
- `releaseId`
- `changedBy`, `changedAt`, `source`
- `schemaVersion` (N)

### 4.4 運用ルール
- 新版反映時:
  1. 現行行の `validTo` を閉じる
  2. 新行を `validFrom=反映時刻`, `validTo=null` で追加

## 5. `cfp-ddb-sensor-setting-current`
### 5.1 目的
- センサー設定の現在値を管理する（1センサー1行）。

### 5.2 キー
- `PK = facilityId` (S)
- `SK = facilitySensorId` (S)
  - 形式: `{facilityId}#{sensorId}`

### 5.3 主属性
- 基本:
  - `facilityId`, `facilityName`
  - `areaId`, `areaName`
  - `lineId`, `lineName`
  - `facilitySensorId`, `sensorId`
  - `modelId`, `sensorCode`, `deviceName`
  - `measurementMode`, `frequency`
  - `description`, `isActive`
- 回路:
  - `circuits.A`, `circuits.B`, `circuits.C`, `circuits.D`（Map）
  - 各回路属性:
    - `target`
    - `phaseSelectEnabled`
    - `powerPhase`
    - `powerFactor`
    - `ctConnection`
    - `equipmentId`
    - `equipmentName`
- 版/監査:
  - `effectiveFrom`（この設定が有効になった時刻）
  - `releaseId`
  - `version`
  - `updatedAt`, `updatedBy`, `source`
  - `schemaVersion`

### 5.4 GSI（推奨）
- `GSI1`（sensorId検索）
  - `PK=facilityId`, `SK=sensorId`
- `GSI2`（更新順）
  - `PK=facilityId`, `SK=updatedAt`

### 5.5 制約（サーバー側検証）
- A-B、C-D の相関制約を保存時に検証:
  - `THREE_PHASE_3WIRE` / `SINGLE_PHASE_3WIRE` は右回路を左回路へ従属
  - `SINGLE_PHASE_2WIRE` は右回路独立を許可
- 不正値は `400 VALIDATION_ERROR` で拒否する。

## 6. `cfp-ddb-sensor-setting-history`
### 6.1 目的
- 計画切替時に「切替直前の current 一覧」を保持する（短期履歴）。

### 6.2 キー
- `PK = facilityId`
- `SK = historyKey`
  - 例: `REL#{releaseId}#AT#{switchedAt}#SENSOR#{facilitySensorId}`

### 6.3 運用ルール
- 計画切替時のみ current をコピーして保存する。
- 期間中の細かい更新ではこのテーブルは更新しない。
- 細かい履歴は S3 側で `effectiveFrom/effectiveTo` を持つイベントとして管理する。
- `schemaVersion` は current と同値を保持する。

## 7. `cfp-ddb-release-meta`
### 7.1 目的
- 版管理のヘッダ情報を保持する。

### 7.2 キー
- `PK = facilityId`
- `SK = releaseId`

### 7.3 主属性
- `releaseId`
- `status` (`DRAFT|APPLIED|FAILED|ROLLED_BACK`)
- `effectiveStart`, `effectiveEnd`
- `cloudConfiguredAt`
- `mobileAppliedAt`
- `appliedBy`
- `source` (`web|mobile`)
- `summary`（件数、対象範囲）
- `snapshotS3Key`（履歴スナップショット参照先）
- `schemaVersion` (N)

## 7.4 `cfp-ddb-config-release-items`
### 目的
- 1 release 配下で有効なフロア/ライン組合せとセンサー設定参照を保持する。

### キー
- `PK = facilityId`
- `SK = releaseItemKey`（例: `REL#{releaseId}#FLOOR#{floorId}#LINE#{lineId}`）

### 主属性
- `releaseId`
- `facilityId`, `floorId`, `lineId`
- `sensorSettingRef`（`facilitySensorId` など）
- `validFrom`, `validTo`
- `remark`
- `schemaVersion`

## 8. 更新トランザクション（推奨）
- 1リクエストで以下を整合更新:
1. `sensor-setting-current` 旧値を取得（`version`確認）
2. APIで受けた `appliedAt` を新設定の `effectiveFrom` として採用
3. 旧設定は `old.effectiveFrom ~ appliedAt` を履歴イベント化（S3非同期出力）
4. `sensor-setting-current` へ新値更新（`version + 1`）
5. `release-meta` を更新
6. 必要に応じて `org-current/history` も同一リリースで更新

## 9. S3履歴（センサー細粒度）
- 保存先例: `s3://cfp-config-history/sensor-change-events/year=YYYY/month=MM/day=DD/facilityId=.../`
- レコード必須項目:
  - `eventId`, `eventAt`, `facilityId`, `facilitySensorId`, `sensorId`
  - `effectiveFrom`, `effectiveTo`
  - `before`, `after`
  - `appliedAt`, `updatedAt`, `updatedBy`, `source`, `releaseId`
- 形式: Parquet（標準）

## 10. モバイルCSVエクスポートとの関係
- API: `POST /v1/sensor-configs/current/export`
- 参照テーブル: `cfp-ddb-sensor-setting-current`
- 出力単位: 1センサー1行
- 回路A-Dは `circuitA_*` ~ `circuitD_*` 列に展開

## 11. 命名規則
- `current`: 現在値テーブル
- `history`: 切替時スナップショットテーブル
- `release-meta`: 版メタテーブル
- スキーマ版は各レコードの `schemaVersion` 属性で管理する
