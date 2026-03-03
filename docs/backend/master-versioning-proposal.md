# マスタ期間版管理・反映履歴 設計提案

## 1. 要件整理（今回追加分）
- 工場配下の有効な「フロア/ライン組み合わせ + センサー設定」を期間単位で管理したい
- クラウドで設定しても即時反映せず、スマホアプリ経由の手動反映とする
- クラウド設定日とアプリ反映日を両方管理したい
- 先の設定は最大2世代まで事前登録したい
- 履歴は以下で分離したい
  - 計画切替時（例: 計画1へ切替）直前の設定一覧は DynamoDB に保持
  - 日々の細かい設定変更履歴は S3 に保持
- 工場/フロア/ラインに備考を持たせたい
- 現在有効な設定は「いつから有効か（From）」を current に保持したい
- 現在設定に更新が入ったら、旧設定の有効終了時刻（To）を確定して履歴へ残したい
- アプリ反映は遅延反映のため、アプリから「設定変更日（反映時刻）」付きで受けたい

## 2. 推奨構成（コスト/運用のバランス）
`Current + Next(最大2) + 切替時スナップショット(history)` を DynamoDB、
細粒度監査は S3（Parquet）へ退避する。

### 2.1 DynamoDB（オンライン参照）
- `cfp-ddb-org-current`
  - 工場/フロア/ラインの現行定義（備考付き）
- `cfp-ddb-config-release`
  - 期間版セットのメタ
  - 例: `releaseId`, `facilityId`, `effectiveStart`, `effectiveEnd`, `status`, `plannedApplyAt`, `cloudConfiguredAt`, `mobileAppliedAt`, `appliedBy`, `schemaVersion`
  - `status`: `PLANNED | ACTIVE | EXPIRED | CANCELED`
- `cfp-ddb-config-release-items`
  - 各 release の対象（有効なフロア/ライン組み合わせ + センサー設定参照）
- `cfp-ddb-sensor-setting-current`
  - 現在有効なセンサー設定（1センサー1行）
  - `effectiveFrom` を必須管理
- `cfp-ddb-sensor-setting-history`
  - 計画切替時に「切替直前の設定一覧」をスナップショット保存
  - 保持対象は直近1世代（必要期間）を基本とする

### 2.2 S3（長期履歴）
- バケット例: `s3://cfp-config-history/`
- 保存単位:
  - `release-meta/yyyy/mm/dd/{releaseId}.json`
  - `release-items/yyyy/mm/dd/{releaseId}.parquet`
  - `sensor-change-events/year=YYYY/month=MM/day=DD/facilityId=.../*.parquet`
- 推奨は Parquet（分析コスト低）を標準とし、CSVは必要時のみ出力

### 2.3 非同期イベント
- 設定変更イベントを `EventBridge` に発行
- 監査・履歴退避は `EventBridge -> SQS -> Lambda` で非同期処理
- 失敗時は DLQ で再処理可能にする

## 3. センサー履歴の確定ルール（今回反映）
### 3.1 current 更新時（期間中の設定変更）
1. `sensor-setting-current` の旧レコードを取得（`effectiveFrom=oldFrom`）
2. リクエストの反映時刻（`appliedAt`）を受ける
3. 旧設定の有効期間を `oldFrom ~ appliedAt` として履歴イベント化
4. 新設定を current に保存（`effectiveFrom=appliedAt`）
5. 履歴イベントを S3（Parquet）へ非同期出力

### 3.2 計画切替時（例: 計画1が有効化）
1. 切替直前の current 一覧を `cfp-ddb-sensor-setting-history` にスナップショット保存
2. その後、計画の設定を current へ反映
3. 切替イベントを S3 にも出力（監査用途）

### 3.3 アプリ反映時刻の取り扱い
- アプリ反映APIは `mobileAppliedAt` と、必要に応じてセンサーごとの `appliedAt` を受ける
- クラウド更新時刻（`updatedAt`）とは分離して記録する

## 4. ユーザー案との比較
- 共通:
  - 期間管理
  - クラウド設定日/アプリ反映日の両管理
  - DynamoDB短期 + S3長期（細粒度）
  - 非同期バッチで履歴出力
- 改善提案:
  - 「最大2世代先」は `release status=PLANNED` で明示管理
  - 長期保管は Parquet 優先（Athena分析コスト低減）
  - 監査ログをイベント化して書き込み負荷を本APIから分離

## 5. 先行実装してよい部分
- 工場/フロア/ラインに `remark` 属性を追加
- マスタ管理UIで備考を登録/編集可能にする
- CSV一括追加も備考列対応にする
- センサーcurrent更新時の `effectiveFrom` 管理
- センサー変更イベント（S3出力）の土台実装

## 6. 次実装（合意後）
1. `config-release` / `config-release-items` テーブル追加（CloudFormation）
2. `sensor-setting-history` テーブル追加（切替時スナップショット用）
3. current更新APIの拡張
   - `appliedAt` 受け取り
   - old設定の `From-To` を履歴イベント化
4. Release API
   - 期間版作成
   - 期間重複チェック
   - 先2世代制約チェック
5. モバイル反映API
   - `mobileAppliedAt` 記録
6. 履歴退避パイプライン
   - EventBridge + SQS + Lambda + S3(Parquet)
