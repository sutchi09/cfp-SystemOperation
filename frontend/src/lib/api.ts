// src/lib/api.ts
//
// CFP Portal API client (fetch-based)
// - Cognito login: POST /auth/login (no auth required)
// - Protected APIs: Authorization: Bearer <accessToken|idToken>
//   - GET  /files
//   - POST /downloads/create-zip
//   - GET  /sensors?facilityId=...
//   - POST /sensors
//   - GET  /sensors/{sensorId}?facilityId=...
//   - PUT  /sensors/{sensorId}?facilityId=...
//   - DELETE /sensors/{sensorId}?facilityId=...

import type { Tokens } from "./auth";
import { loadTokens } from "./auth";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

/* =========================
 * Types
 * ========================= */

export type LoginResponse = {
  accessToken?: string;
  idToken?: string;
  refreshToken?: string;

  // Cognito token endpoint style
  access_token?: string;
  id_token?: string;
  refresh_token?: string;

  expires_in?: number;
  token_type?: string;

  [key: string]: any;
};

export type FilesIndexItem = {
  fileId: string;
  path: string; // e.g. "matsuo_1/2026/01/04"
  name: string; // e.g. "EM-B01T_250900115_20260104103901_01.csv"
  dataDate: string; // "YYYY-MM-DD"
  sizeBytes?: number;
  updatedAt?: string;
};

export type FilesIndexResponse = {
  generatedAt?: string;
  items: FilesIndexItem[];
};

export type CreateZipRequest = {
  items: Array<{
    fileId: string;
    path: string;
    name: string;
    dataDate?: string;
  }>;
};

export type CreateZipResponse = {
  downloadUrl?: string; // presigned URL
  jobId?: string; // async pattern
  message?: string;

  [key: string]: any;
};

export type GetFileDownloadUrlResponse = {
  downloadUrl: string; // presigned URL
  key?: string;
  fileName?: string;
  expiresIn?: number;

  // backend error shape (if any)
  error?: { code?: string; message?: string };

  [key: string]: any;
};

/** Sensor master item (plain JSON as returned by Lambda) */
export type SensorItem = {
  facilityId: string;
  sensorId: string; // e.g. "EM-B01T" (API path uses this)
  sensorCode: string; // e.g. "250900115"
  machineName: string; // e.g. "冷凍庫A"
  description?: string;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;

  [key: string]: any;
};

export type ListSensorsResponse = {
  items: SensorItem[];
};

export type SensorMastersResponse = {
  requestId?: string;
  data?: {
    facilities?: Array<{ facilityId?: string; facilityName?: string; name?: string }>;
    areas?: Array<{ facilityId?: string; areaId?: string; areaName?: string; name?: string }>;
    lines?: Array<{ facilityId?: string; areaId?: string; lineId?: string; lineName?: string; name?: string }>;
    equipments?: Array<{
      facilityId?: string;
      areaId?: string;
      lineId?: string;
      equipmentId?: string;
      equipmentName?: string;
      name?: string;
    }>;
  };
  error?: { code?: string; message?: string } | null;
};

export type GetSensorResponse = {
  item: SensorItem;
};

export type CreateSensorRequest = {
  facilityId: string;
  sensorId: string;
  sensorCode: string;
  machineName: string;
  description?: string;
  isActive?: boolean;
};

export type CreateSensorResponse = {
  message?: string;
  item?: SensorItem;

  [key: string]: any;
};

export type UpdateSensorRequest = {
  /** required for composite key operations (Query/Update/Delete) */
  facilityId: string;
  sensorCode?: string;
  machineName?: string;
  description?: string;
  isActive?: boolean;
};

export type UpdateSensorResponse = {
  message?: string;
  item?: SensorItem;

  [key: string]: any;
};

export type DeleteSensorResponse = {
  message?: string;
  facilityId?: string;
  sensorId?: string;

  [key: string]: any;
};

export type OrgEntityType = "FACILITY" | "FLOOR" | "LINE";

export type OrgMasterItem = {
  entityType: OrgEntityType;
  facilityId: string;
  facilityName?: string;
  floorId?: string;
  floorName?: string;
  lineId?: string;
  lineName?: string;
  effectiveStart: string;
  effectiveEnd: string;
  isActive?: boolean;
  sortOrder?: number;
  remark?: string;
  version?: number;
  schemaVersion?: number;
  updatedAt?: string;
  updatedBy?: string;
  entityKey?: string;
  [key: string]: any;
};

export type OrgListResponse = {
  requestId?: string;
  data?: {
    facilities?: OrgMasterItem[];
    floors?: OrgMasterItem[];
    lines?: OrgMasterItem[];
    nextToken?: string | null;
  };
  error?: { code?: string; message?: string } | null;
};

export type OrgCommandResponse = {
  requestId?: string;
  data?: { affectedCount?: number; message?: string };
  error?: { code?: string; message?: string } | null;
};

export type OrgCsvPreviewResponse = {
  requestId?: string;
  data?: {
    previewToken?: string;
    toCreate?: any[];
    toUpdate?: any[];
    unchanged?: any[];
    invalid?: any[];
  };
  error?: { code?: string; message?: string } | null;
};

/* =========================
 * Helpers
 * ========================= */

function assertBaseUrl() {
  if (!API_BASE_URL) throw new Error("VITE_API_BASE_URL is not defined");
}

function buildUrl(path: string): string {
  assertBaseUrl();
  const base = API_BASE_URL.replace(/\/+$/, "");
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${base}${p}`;
}

function buildUrlWithQuery(path: string, query?: Record<string, string | undefined | null>): string {
  const url = buildUrl(path);
  if (!query) return url;

  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    params.set(k, v);
  }

  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

async function readJsonSafe(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function extractErrorMessage(data: any, res: Response): string {
  const msg =
    data?.error?.message ||
    data?.message ||
    (typeof data?.error === "string" ? data.error : null) ||
    data?.Message ||
    null;

  return msg || `API Error: ${res.status} ${res.statusText}`;
}

async function handleJsonResponse<T>(res: Response): Promise<T> {
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(extractErrorMessage(data, res));
  }
  return data as T;
}

function requireTokens(): Tokens {
  const tokens = loadTokens();
  if (!tokens) throw new Error("ログイン情報がありません。再度ログインしてください。");
  return tokens;
}

/**
 * 認証ヘッダ（API Gateway JWT Authorizer 向け）
 * - accessToken 優先、無ければ idToken
 */
function buildAuthHeader(tokens?: Tokens): Record<string, string> {
  const t = tokens ?? requireTokens();
  const bearer = t.accessToken || t.idToken;
  if (!bearer) return {};
  return { Authorization: `Bearer ${bearer}` };
}

/* =========================
 * APIs
 * ========================= */

/** POST /auth/login (no auth) */
export async function login(username: string, password: string): Promise<LoginResponse> {
  const res = await fetch(buildUrl("/auth/login"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });

  return handleJsonResponse<LoginResponse>(res);
}

/** GET /files (auth required) */
export async function listFiles(): Promise<FilesIndexResponse> {
  const tokens = requireTokens();

  const res = await fetch(buildUrl("/files"), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
  });

  return handleJsonResponse<FilesIndexResponse>(res);
}

/** POST /downloads/create-zip (auth required) */
export async function createZip(req: CreateZipRequest): Promise<CreateZipResponse> {
  const tokens = requireTokens();

  const res = await fetch(buildUrl("/downloads/create-zip"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
    body: JSON.stringify(req),
  });

  return handleJsonResponse<CreateZipResponse>(res);
}

/** GET /downloads/file?fileId=... (auth required) */
export async function getFileDownloadUrl(fileId: string): Promise<GetFileDownloadUrlResponse> {
  const tokens = requireTokens();
  if (!fileId) throw new Error("fileId is required");

  const url = buildUrlWithQuery("/downloads/file", { fileId });

  const res = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
  });

  return handleJsonResponse<GetFileDownloadUrlResponse>(res);
}


/** GET /sensors?facilityId=... (auth required) */
export async function listSensors(params?: { facilityId?: string }): Promise<ListSensorsResponse> {
  const tokens = requireTokens();

  const url = buildUrlWithQuery("/sensors", {
    facilityId: params?.facilityId,
  });

  const res = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
  });

  return handleJsonResponse<ListSensorsResponse>(res);
}

/** GET /sensors/masters (auth required) */
export async function listSensorMasters(): Promise<SensorMastersResponse> {
  const tokens = requireTokens();
  const res = await fetch(buildUrl("/sensors/masters"), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
  });
  return handleJsonResponse<SensorMastersResponse>(res);
}
/**
 * GET /sensors/{sensorId}?facilityId=...
 * - If facilityId is provided, backend can do GetItem (fast)
 * - If not, backend may fallback to scan (slow). Prefer passing facilityId.
 */
export async function getSensor(sensorId: string, params?: { facilityId?: string }): Promise<GetSensorResponse> {
  const tokens = requireTokens();

  const url = buildUrlWithQuery(`/sensors/${encodeURIComponent(sensorId)}`, {
    facilityId: params?.facilityId,
  });

  const res = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
  });

  return handleJsonResponse<GetSensorResponse>(res);
}

/** POST /sensors (auth required) */
export async function createSensor(req: CreateSensorRequest): Promise<CreateSensorResponse> {
  const tokens = requireTokens();

  const res = await fetch(buildUrl("/sensors"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
    body: JSON.stringify(req),
  });

  return handleJsonResponse<CreateSensorResponse>(res);
}

/**
 * PUT /sensors/{sensorId}?facilityId=...
 * Note: facilityId is required because the DynamoDB key is (facilityId, sensorId)
 */
export async function updateSensor(sensorId: string, req: UpdateSensorRequest): Promise<UpdateSensorResponse> {
  const tokens = requireTokens();
  if (!req.facilityId) throw new Error("facilityId is required for updateSensor");

  const url = buildUrlWithQuery(`/sensors/${encodeURIComponent(sensorId)}`, {
    facilityId: req.facilityId,
  });

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
    body: JSON.stringify(req),
  });

  return handleJsonResponse<UpdateSensorResponse>(res);
}
/**
 * DELETE /sensors/{sensorId}?facilityId=...
 * Note: facilityId is required because the DynamoDB key is (facilityId, sensorId)
 */
export async function deleteSensor(sensorId: string, facilityId: string): Promise<DeleteSensorResponse> {
  const tokens = requireTokens();
  if (!facilityId) throw new Error("facilityId is required for deleteSensor");

  const url = buildUrlWithQuery(`/sensors/${encodeURIComponent(sensorId)}`, {
    facilityId,
  });

  const res = await fetch(url, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
  });

  return handleJsonResponse<DeleteSensorResponse>(res);
}

/** GET /v1/orgs/masters */
export async function listOrgMasters(params?: {
  facilityId?: string;
  asOf?: string;
  includeInactive?: boolean;
  nextToken?: string;
}): Promise<OrgListResponse> {
  const tokens = requireTokens();
  const url = buildUrlWithQuery("/v1/orgs/masters", {
    facilityId: params?.facilityId,
    asOf: params?.asOf,
    includeInactive:
      params?.includeInactive === undefined ? undefined : String(params.includeInactive),
    nextToken: params?.nextToken,
  });
  const res = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
  });
  return handleJsonResponse<OrgListResponse>(res);
}

/** POST /v1/orgs/masters */
export async function createOrgMaster(req: Record<string, any>): Promise<OrgCommandResponse> {
  const tokens = requireTokens();
  const res = await fetch(buildUrl("/v1/orgs/masters"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
    body: JSON.stringify(req),
  });
  return handleJsonResponse<OrgCommandResponse>(res);
}

/** PUT /v1/orgs/masters */
export async function updateOrgMaster(req: Record<string, any>): Promise<OrgCommandResponse> {
  const tokens = requireTokens();
  const res = await fetch(buildUrl("/v1/orgs/masters"), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
    body: JSON.stringify(req),
  });
  return handleJsonResponse<OrgCommandResponse>(res);
}

/** DELETE /v1/orgs/masters */
export async function deleteOrgMasters(req: {
  targets: Array<Record<string, any>>;
  reason?: string;
}): Promise<OrgCommandResponse> {
  const tokens = requireTokens();
  const res = await fetch(buildUrl("/v1/orgs/masters"), {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
    body: JSON.stringify(req),
  });
  return handleJsonResponse<OrgCommandResponse>(res);
}

/** POST /v1/orgs/masters/csv/preview */
export async function previewOrgMastersCsv(csvText: string): Promise<OrgCsvPreviewResponse> {
  const tokens = requireTokens();
  const res = await fetch(buildUrl("/v1/orgs/masters/csv/preview"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
    body: JSON.stringify({ csvText }),
  });
  return handleJsonResponse<OrgCsvPreviewResponse>(res);
}

/** POST /v1/orgs/masters/csv/apply */
export async function applyOrgMastersCsv(previewToken: string): Promise<OrgCommandResponse> {
  const tokens = requireTokens();
  const res = await fetch(buildUrl("/v1/orgs/masters/csv/apply"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(tokens),
    },
    body: JSON.stringify({ previewToken }),
  });
  return handleJsonResponse<OrgCommandResponse>(res);
}
