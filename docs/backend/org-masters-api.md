# 工場/フロア/ライン管理 API 仕様書（Step1 凍結版）

## 1. 目的
- Web の「工場 / フロア / ライン管理画面」から、工場配下の構成マスタを管理する。
- 管理対象は `FACILITY` / `FLOOR` / `LINE`。
- 期間（`effectiveStart` / `effectiveEnd`）付きで current テーブル内に保持する。

## 2. 方針（確定）
- ルート: `/v1/orgs/masters`
- Lambda: `cfp-lambda-orgs-management`（新規1本）
- テーブル: `cfp-ddb-org-current` のみ（履歴専用テーブルは作らない）
- 認証: 既存 Web API と同様、JWT 必須
- 削除: 物理削除ではなく論理削除（カスケード）
- CSV: 削除行は受け付けない。既存キーは更新として扱う（preview/apply の2段階）

## 3. API 一覧
| Method | Path | 用途 |
|---|---|---|
| GET | `/v1/orgs/masters` | 一覧取得（ツリー/一覧の元データ） |
| POST | `/v1/orgs/masters` | 単体追加 |
| PUT | `/v1/orgs/masters` | 単体更新 |
| DELETE | `/v1/orgs/masters` | 単体/複数の論理削除（カスケード） |
| POST | `/v1/orgs/masters/csv/preview` | CSV適用前の差分確認 |
| POST | `/v1/orgs/masters/csv/apply` | CSV確定適用 |

## 4. レスポンス共通
```json
{
  "requestId": "string",
  "data": {},
  "error": null
}
```

エラー時:
```json
{
  "requestId": "string",
  "data": null,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "message"
  }
}
```

## 5. データモデル（DynamoDB）
### 5.1 テーブル
- `cfp-ddb-org-current`

### 5.2 キー
- `PK = facilityId`
- `SK = {entityType}#{entityId}#{effectiveStart}`
  - `entityType`: `FACILITY` / `FLOOR` / `LINE`
  - `entityId`:
    - FACILITY: `{facilityId}`
    - FLOOR: `{floorId}`
    - LINE: `{floorId}#{lineId}`
  - `effectiveStart`: ISO8601 UTC（例: `2026-03-01T00:00:00Z`）

### 5.3 主属性
- 共通:
  - `entityType`, `facilityId`, `effectiveStart`, `effectiveEnd`
  - `isActive`, `remark`, `sortOrder`
  - `version`, `schemaVersion`
  - `createdAt`, `createdBy`, `updatedAt`, `updatedBy`
  - `deletedAt`, `deletedBy`, `source`
- FACILITY:
  - `facilityName`
- FLOOR:
  - `floorId`, `floorName`
- LINE:
  - `floorId`, `lineId`, `lineName`

### 5.4 制約
- `effectiveStart < effectiveEnd`
- 同一エンティティ（`facilityId + entityType + entityId`）で期間重複禁止
- LINE は存在する FLOOR 配下のみ許可
- FLOOR は存在する FACILITY 配下のみ許可

## 6. 一覧取得（GET）
### 6.1 Query
- `facilityId` (optional)
- `asOf` (optional, ISO8601 UTC, default: 現在UTC)
- `includeInactive` (optional, default: `false`)
- `nextToken` (optional, 将来拡張、現時点は未使用返却可)

### 6.2 挙動
- `asOf` が期間内（`effectiveStart <= asOf < effectiveEnd`）の行を返す。
- `includeInactive=false` の場合は `isActive=true` のみ返す。
- UI 用に `facilities`, `floors`, `lines` を返す。

## 7. 単体登録/更新
### 7.1 POST / PUT 共通入力
- `entityType` 必須（`FACILITY` / `FLOOR` / `LINE`）
- `facilityId` 必須
- `effectiveStart`, `effectiveEnd` 必須
- 名称IDは entityType に応じて必須

### 7.2 必須条件
- FACILITY:
  - `facilityName`
- FLOOR:
  - `floorId`, `floorName`
- LINE:
  - `floorId`, `lineId`, `lineName`

## 8. 削除（DELETE）
### 8.1 入力
```json
{
  "targets": [
    { "entityType": "FACILITY", "facilityId": "matsuo_1", "effectiveStart": "2026-03-01T00:00:00Z" }
  ],
  "reason": "user request"
}
```

### 8.2 挙動
- 対象行を `isActive=false` に更新し、`deletedAt/deletedBy` を記録。
- FACILITY 削除時は配下 FLOOR/LINE も論理削除。
- FLOOR 削除時は配下 LINE も論理削除。

## 9. CSV 一括登録
## 9.1 CSV ヘッダー（固定）
```text
entityType,facilityId,facilityName,floorId,floorName,lineId,lineName,effectiveStart,effectiveEnd,isActive,sortOrder,remark
```

### 9.2 ヘッダー別の値条件
| CSVヘッダー一覧 | 値条件 | 備考 |
|---|---|---|
| `entityType` | `FACILITY` / `FLOOR` / `LINE` | 必須 |
| `facilityId` | 文字列 | 必須 |
| `facilityName` | 文字列 | `FACILITY` のとき必須 |
| `floorId` | 文字列 | `FLOOR` / `LINE` のとき必須 |
| `floorName` | 文字列 | `FLOOR` のとき必須 |
| `lineId` | 文字列 | `LINE` のとき必須 |
| `lineName` | 文字列 | `LINE` のとき必須 |
| `effectiveStart` | ISO8601 UTC | 必須 |
| `effectiveEnd` | ISO8601 UTC | 必須 |
| `isActive` | `true` / `false` | 省略時 `true` |
| `sortOrder` | 整数 | 省略可 |
| `remark` | 文字列 | 省略可 |

### 9.3 preview（POST /csv/preview）
- 入力: CSV本文（テキストまたはJSON配列）
- 出力:
  - `toCreate`: 新規
  - `toUpdate`: 既存更新
  - `unchanged`: 変更なし
  - `invalid`: エラー行
- UIは `toUpdate` 一覧を確認ポップアップ表示してから apply。

### 9.4 apply（POST /csv/apply）
- 入力: preview結果の確定対象（または同一CSV + previewToken）
- 挙動: `toCreate`/`toUpdate` を `TransactWriteItems` で反映。
- 削除処理は行わない。

## 10. ページング方針
- 現時点は無効（全件返却）で運用。
- ただし将来拡張のため、レスポンスに `nextToken` フィールドを持てる形を維持する。

## 11. ステータスコード
- `200` 正常
- `400` バリデーションエラー
- `401` 未認証
- `403` 権限なし
- `404` 対象なし
- `409` 競合（期間重複/version不整合）
- `500` サーバーエラー

