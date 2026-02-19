# フロントエンド設計書（目次）

## 1. 目的
- フロントエンド画面設計を、画面ごとに分割して管理する。
- 本ドキュメントは目次と共通情報のみを扱う。

## 2. 共通情報
- 技術スタック
  - React 19 + TypeScript + Vite 7
  - ルーティング: `react-router-dom`
- ルート構成
  - `/login`
  - `/app/sensor-data`
  - `/app/sensors`
- 共通レイアウト
  - ヘッダー: `frontend/src/components/AppHeader.tsx`
  - サイドバー: `frontend/src/components/Sidebar.tsx`
  - レイアウト定義: `frontend/src/App.tsx`

## 2.1 画面遷移（Mermaid）
```mermaid
flowchart TD
  A["/"] --> B["/login"]
  B -->|認証成功| C["/app/sensor-data"]
  B -->|認証失敗| B
  C --> D["/app/sensors"]
  D --> C
  C -->|ログアウト| B
  D -->|ログアウト| B
  X["未定義パス *"] --> B
```

## 3. 画面別設計書
- ログイン画面: `docs/frontend/screens/login.md`
- センサーデータDL画面: `docs/frontend/screens/sensor-data-download.md`
- センサー設定管理画面: `docs/frontend/screens/sensor-manager.md`

## 4. 補足
- 外部基盤側（AWS等）の詳細設計は本資料の対象外とし、別資料で管理する。
- API 設計（API Gateway / 認証 / エンドポイント一覧）は `docs/backend/api-management.md` を参照。
