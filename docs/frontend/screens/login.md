# ログイン画面設計書

## 1. 対象
- 画面コンポーネント: `frontend/src/pages/Login/Login.tsx`
- スタイル: `frontend/src/pages/Login/login.css`
- ルート: `/login`

## 2. 画面概要
- ユーザーIDとパスワードを入力し、認証を行う。
- 認証成功時はアプリ本体トップ（`/app/sensor-data`）へ遷移する。
- 認証失敗時はエラーメッセージを表示する。

## 3. UI要素
- 入力
  - ユーザーID（`username`）
  - パスワード（`password`）
- ボタン
  - ログイン
- 表示
  - 失敗時エラーボックス
  - 送信中はボタン文言を `サインイン中...` に変更

## 4. 状態管理
- `username: string`
- `password: string`
- `loading: boolean`
- `error: string | null`

## 5. 処理フロー
1. フォーム送信で `onSubmit` 実行。
2. `login(username, password)` を呼び出す。
3. レスポンスからトークンを正規化して `saveTokens` で保存する。
4. `/app/sensor-data` に遷移する。
5. 失敗時は `error` を設定し、`clearTokens` を実行する。

## 5.1 処理フロー図（Mermaid）
```mermaid
flowchart TD
  A["ログイン画面表示"] --> B["ユーザーID/パスワード入力"]
  B --> C["ログイン押下(onSubmit)"]
  C --> D["login(username, password)"]
  D --> E{成功?}
  E -->|Yes| F["トークン正規化"]
  F --> G["saveTokens(authTokens)"]
  G --> H["/app/sensor-data へ遷移"]
  E -->|No| I["error設定"]
  I --> J["clearTokens()"]
  J --> B
```

## 6. 利用API/ライブラリ
- `POST /auth/login`（公開 API / JWT 不要）
- `saveTokens`, `clearTokens`（`frontend/src/lib/auth.ts`）
- `useNavigate`（`react-router-dom`）

## 7. 関数一覧
- `Login()`
  - 画面コンポーネント本体。
- `onSubmit(e: React.FormEvent)`
  - フォーム送信時の認証処理。

## 8. 入出力バリデーション
- 必須入力
  - `username`
  - `password`
- トークン必須判定
  - `accessToken` または `idToken` が無い場合は失敗扱い。

## 9. API応答補足
- `POST /auth/login` は通常 `200` でトークンを返す。
- Cognito Challenge が必要な場合は `409 CHALLENGE_REQUIRED` が返る仕様。
- 現在の画面実装では `409` もエラー表示として扱う（Challenge 継続フローは未実装）。
