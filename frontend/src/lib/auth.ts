// src/lib/auth.ts

// 型定義（type はコンパイル後は消える）
export type Tokens = {
  accessToken?: string;
  idToken?: string;
  refreshToken?: string;
};

const STORAGE_KEY = "authTokens";

export function saveTokens(tokens: Tokens) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
  } catch (e) {
    console.warn("saveTokens failed", e);
  }
}

export function loadTokens(): Tokens | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Tokens;
  } catch (e) {
    console.warn("loadTokens failed", e);
    return null;
  }
}

export function clearTokens() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {
    console.warn("clearTokens failed", e);
  }
}

/**
 * API呼び出し用 Authorization ヘッダ生成
 */
export function getAuthHeader(tokens?: Tokens): Record<string, string> {
  const t = tokens ?? loadTokens();
  if (!t) return {};

  const bearer = t.idToken || t.accessToken;
  if (!bearer) return {};

  return {
    Authorization: `Bearer ${bearer}`,
  };
}

