// src/lib/api.ts

import type { Tokens } from "./auth";   // ← 型として import
import { getAuthHeader, loadTokens } from "./auth";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

/* ========= 型定義 ========= */

export type LoginResponse = {
  accessToken?: string;
  idToken?: string;
  refreshToken?: string;
  // バックエンドで追加されるフィールドがあればここに拡張
  [key: string]: any;
};

export type CreateUploadUrlResponse = {
  uploadUrl: string; // S3のPresigned URL
  objectKey?: string; // バックエンド側で決めたS3キー（任意）
};

/* ========= 共通ヘルパ ========= */

async function handleJsonResponse<T>(res: Response): Promise<T> {
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    // JSONでない場合もあるので無視
  }

  if (!res.ok) {
    const message =
      data?.message ||
      data?.error ||
      `API Error: ${res.status} ${res.statusText}`;
    throw new Error(message);
  }

  return data as T;
}

/* ========= API関数 ========= */

/**
 * ログインAPI
 * Lambda① + API Gateway側は
 *   POST /login
 *   body: { username, password }
 * を想定
 */
export async function login(
  username: string,
  password: string
): Promise<LoginResponse> {
  const res = await fetch(`${API_BASE_URL}/auto/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });

  return handleJsonResponse<LoginResponse>(res);
}

/**
 * アップロード用のPresigned URLを発行してもらうAPI
 * Lambda② + API Gateway側は
 *   POST /upload/url
 *   body: { fileName, contentType }
 * Authorization: Bearer <idToken or accessToken>
 * を想定
 */
export async function createUploadUrl(
  file: File
): Promise<CreateUploadUrlResponse> {
  const tokens: Tokens | null = loadTokens();
  if (!tokens) {
    throw new Error("ログイン情報がありません。再度ログインしてください。");
  }

  const headers: HeadersInit = {
    "Content-Type": "application/json",
    ...getAuthHeader(tokens),
  };

  const body = {
    fileName: file.name,
    contentType: file.type || "text/csv",
  };

  const res = await fetch(`${API_BASE_URL}/upload/url`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  return handleJsonResponse<CreateUploadUrlResponse>(res);
}

/**
 * S3のPresigned URLに対して実際にPUTする処理
 * （CORS設定がS3側・CloudFront側で必要）
 */
export async function uploadFileToS3(
  uploadUrl: string,
  file: File
): Promise<void> {
  const res = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": "text/csv",                // ← presign と同じ
      "x-amz-server-side-encryption": "AES256",  // ← presign と同じ
    },    
    body: file,
  });

  if (!res.ok) {
    throw new Error(
      `S3アップロードに失敗しました: ${res.status} ${res.statusText}`
    );
  }
}

