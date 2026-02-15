// src/pages/Login/Login.tsx

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import "./login.css";
import { login } from "../../lib/api";
import { clearTokens, saveTokens } from "../../lib/auth";

export default function Login() {
  const nav = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    setError(null);
    setLoading(true);

    try {
      // ① 認証 API 呼び出し
      const data = await login(username.trim(), password);

      // ② トークン取り出し＆保存
      const tokens = {
        accessToken: data.accessToken ?? data.access_token,
        idToken: data.idToken ?? data.id_token,
        refreshToken: data.refreshToken ?? data.refresh_token,
      };

      if (!tokens.accessToken && !tokens.idToken) {
        console.error("login response:", data);
        throw new Error("トークン取得に失敗しました");
      }

      saveTokens(tokens);

      // ③ アップロード画面へ遷移
      nav("/app/sensor-data", { replace: true });
    } catch (err: any) {
      console.error("login failed", err);
      setError(err?.message || "ログインに失敗しました");
      clearTokens();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-body">
      <div className="login-wrap">
        <div className="login-card">
          <h1 className="login-title">松尾製作所様向け <br/> センサーデータ管理ポータル</h1>

          <form className="login-form" onSubmit={onSubmit}>
            <div className="form-row">
              <label htmlFor="username">ユーザーID</label>
              <input
                id="username"
                type="text"
                placeholder="例：user001"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
              />
            </div>
            <div className="form-row">
              <label htmlFor="password">パスワード</label>
              <input
                id="password"
                type="password"
                placeholder="********"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>

            {error && <div className="error-box">{error}</div>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? "サインイン中..." : "ログイン"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

