# センサーデータ収集指示 機能設計（UI/UX優先）

## 1. 目的
Web で収集対象（センサー×回路×時間）を登録し、
モバイルアプリが API 経由で取得して収集を実施する。

運用者の使いやすさを最優先し、以下を分離する。
- 設定画面: 収集対象を作る
- 参照画面: 端末取得履歴・完了通知を確認する

この分離により「操作」と「監視」の認知負荷を分け、誤操作を減らす。

---

## 2. UI/UX 方針（根拠）

## 2.1 設定と参照の分離
- 問題: 1画面に混在すると、設定中に運用履歴が混ざり判断が遅くなる
- 方針: 画面を2つに分離
  - `データ取得指示（設定）`
  - `データ取得状況（参照）`
- 効果: タスク切替を減らし、操作ミスと学習コストを下げる

## 2.2 カレンダー型可視化
- 問題: 文字リストのみでは「取得済み/対象/未来」の境界が直感的でない
- 方針: 日×時間のマトリクス表示
  - 収集済み: 黒
  - 未収集: 白
  - 今回対象: 黄
  - 未来時間: グレー
- 効果: 時間軸の重複/漏れを一目で検知可能

## 2.3 センサー行の絞り込み
- 問題: センサー数が多いと視認性が急落
- 方針: 工場/ライン/キーワードで絞り込み
- 効果: 表示負荷を抑え、対象行に集中できる

---

## 3. データ配置の最適解（S3 + DynamoDB）

結論: **指示メタは DynamoDB、配布ペイロードは S3** が最適。

## 理由
- 指示検索・進捗更新: 高頻度・低レイテンシ → DynamoDB向き
- アプリ配布データ: まとまったJSON/CSVを配信 → S3 + Presigned URL向き
- 再配布/監査: S3に版管理しやすい

---

## 4. DynamoDB テーブル設計

## 4.1 `cfp-ddb-collection-directive`
収集指示ヘッダ（1リクエスト1行）

- PK: `requestId`
- 属性:
  - `facilityId`, `facilityName`
  - `lineId`, `lineName`
  - `registeredAt`, `registeredBy`
  - `payloadS3Key`, `payloadVersion`
  - `status` (`REGISTERED|IN_PROGRESS|DONE|PARTIAL|FAILED|CANCELLED`)
  - `totalTargets`, `doneTargets`, `failedTargets`
  - `updatedAt`

GSI:
- `gsi_facility_registeredAt` (PK=`facilityId`, SK=`registeredAt`)

## 4.2 `cfp-ddb-collection-directive-target`
収集対象明細（センサー×回路×時間）

- PK: `requestId`
- SK: `targetKey` (`{sensorId}#{circuit}#{startAt}`)
- 属性:
  - `facilityId`, `lineId`, `equipmentId`, `sensorId`, `circuit`
  - `startAt`, `endAt`
  - `resultStatus` (`PENDING|DONE|FAILED|SKIPPED`)
  - `resultMessage`, `receivedAt`

GSI:
- `gsi_sensor_startAt` (PK=`sensorId`, SK=`startAt`)

## 4.3 `cfp-ddb-collection-device-fetch-log`
どの端末がいつ設定を取得したか

- PK: `requestId`
- SK: `fetchedAt#deviceId`
- 属性: `deviceId`, `appVersion`, `fetchedAt`, `ip`, `status`

## 4.4 `cfp-ddb-collection-completion-log`
完了通知ログ（端末→クラウド）

- PK: `requestId`
- SK: `completedAt#deviceId#targetKey`
- 属性: `deviceId`, `targetKey`, `status`, `message`, `completedAt`

---

## 5. S3 オブジェクト設計

バケット例: `cfp-collection-directive-payloads`

キー例:
- `directives/{facilityId}/{requestId}/payload-v{n}.json`
- `directives/{facilityId}/{requestId}/payload-v{n}.csv`（必要なら）

JSON例:
```json
{
  "requestId": "REQ-20260310-0001",
  "facilityId": "matsuo_1",
  "generatedAt": "2026-03-10T01:00:00Z",
  "targets": [
    {
      "sensorId": "250900108",
      "circuit": "A",
      "startAt": "2026-03-09T10:00:00+09:00",
      "endAt": "2026-03-09T11:00:00+09:00"
    }
  ]
}
```

---

## 6. API 設計（Web / Mobile）

## 6.1 Web
- `POST /v1/collection-directives`
  - 指示登録（DDBヘッダ/明細作成 + S3ペイロード作成）
- `GET /v1/collection-directives?facilityId=...&status=...`
  - 指示一覧
- `GET /v1/collection-directives/{requestId}`
  - 指示詳細
- `GET /v1/collection-directives/{requestId}/timeline`
  - カレンダー表示用集計

## 6.2 Mobile
- `GET /v1/mobile/collection-directives/latest?facilityId=...&deviceId=...`
  - 最新配布対象の取得（取得ログも同時記録）
- `POST /v1/mobile/collection-directives/{requestId}/completion`
  - 完了通知（明細ステータス更新 + 完了ログ記録）

---

## 7. 取得方式（キャッシュ vs 差分）の提案

## 推奨: ハイブリッド
- 参照一覧: 差分取得（`updatedAfter`）
- 参照詳細: 都度取得（最新優先）
- モバイル配布: ETag/If-None-Match で差分配布

## 理由
- 完全都度取得: 正確だが重い
- 完全キャッシュ: 進捗の鮮度が落ちる
- ハイブリッド: UX とコストのバランスが良い

---

## 8. 今回のフロント実装（モック）
- 設定画面: `/app/data-collection-directive`
  - 一括指定 + カレンダー表現 + 登録
- 参照画面: `/app/data-collection-directive-history`
  - request単位の履歴、端末取得、完了通知の参照

補足: 現在は localStorage モック。次段で API へ置換する。
