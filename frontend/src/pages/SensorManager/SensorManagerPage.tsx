import React, { useEffect, useMemo, useState } from "react";
import Modal from "../../components/ui/Modal";
import { loadTokens } from "../../lib/auth";
import "./sensor-manager.css";

type MeasurementMode = "SIMPLE" | "DETAIL";
type Frequency = "50Hz" | "60Hz";
type CircuitTarget = "THREE_PHASE_3WIRE" | "SINGLE_PHASE_3WIRE" | "SINGLE_PHASE_2WIRE";
type Phase = "RS_200V" | "RS_100V" | "RN_100V" | "LN_200V" | "LN_100V";
type CT = "NONE" | "50A" | "100A" | "200A" | "400A" | "600A";

type Circuit = {
  target: CircuitTarget;
  phaseEnabled: boolean;
  powerPhase: Phase;
  powerFactor: number; // 0-100
  ct: CT;
  installationName: string;
};

type SensorRow = {
  facilitySensorId: string; // internal key only (一覧には表示しない)
  facilityId: string;
  facilityName: string;
  areaId: string;
  areaName: string;
  lineId: string;
  lineName: string;
  modelId: string;
  sensorId: string;
  deviceName: string;
  measurementMode: MeasurementMode;
  frequency: Frequency;
  updatedAt: string; // YYYY-MM-DD HH:mm
  circuits: { A: Circuit; B: Circuit; C: Circuit; D: Circuit };
};

type Facility = { facilityId: string; facilityName: string };
type Area = { areaId: string; areaName: string; facilityId: string };
type Line = { lineId: string; lineName: string; facilityId: string; areaId: string };
type EquipmentMaster = {
  facilityId: string;
  areaId: string;
  lineId: string;
  equipmentId: string;
  equipmentName: string;
};

const CT_OPTIONS: CT[] = ["NONE", "50A", "100A", "200A", "400A", "600A"];
const PHASE_OPTIONS: Record<CircuitTarget, Phase[]> = {
  THREE_PHASE_3WIRE: ["RS_200V", "RS_100V"],
  SINGLE_PHASE_3WIRE: ["RN_100V"],
  SINGLE_PHASE_2WIRE: ["LN_200V", "LN_100V"],
};
const DEP_RULE: Record<CircuitTarget, "AUTO" | Phase[]> = {
  THREE_PHASE_3WIRE: "AUTO",
  SINGLE_PHASE_3WIRE: "AUTO",
  SINGLE_PHASE_2WIRE: ["LN_200V", "LN_100V"],
};

function nowLike(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function clampPF(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.floor(n)));
}

function makeDefaultCircuit(target: CircuitTarget): Circuit {
  return {
    target,
    phaseEnabled: true,
    powerPhase: PHASE_OPTIONS[target][0],
    powerFactor: 100,
    ct: "600A",
    installationName: "",
  };
}

function toCsv(rows: SensorRow[]): string {
  const headers = [
    "facilityName",
    "areaName",
    "lineName",
    "modelId",
    "sensorId",
    "A_installationName",
    "B_installationName",
    "C_installationName",
    "D_installationName",
    "measurementMode",
    "frequency",
    "A_target",
    "A_phaseEnabled",
    "A_powerPhase",
    "A_powerFactor",
    "A_ct",
    "B_target",
    "B_phaseEnabled",
    "B_powerPhase",
    "B_powerFactor",
    "B_ct",
    "C_target",
    "C_phaseEnabled",
    "C_powerPhase",
    "C_powerFactor",
    "C_ct",
    "D_target",
    "D_phaseEnabled",
    "D_powerPhase",
    "D_powerFactor",
    "D_ct",
    "updatedAt",
  ];

  const esc = (v: any) => {
    const s = String(v ?? "");
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const lines: string[] = [];
  lines.push(headers.join(","));

  for (const r of rows) {
    const a = r.circuits.A,
      b = r.circuits.B,
      c = r.circuits.C,
      d = r.circuits.D;
    const vals = [
      r.facilityName,
      r.areaName,
      r.lineName,
      r.modelId,
      r.sensorId,
      a.installationName,
      b.installationName,
      c.installationName,
      d.installationName,
      r.measurementMode,
      r.frequency,
      a.target,
      a.phaseEnabled,
      a.powerPhase,
      a.powerFactor,
      a.ct,
      b.target,
      b.phaseEnabled,
      b.powerPhase,
      b.powerFactor,
      b.ct,
      c.target,
      c.phaseEnabled,
      c.powerPhase,
      c.powerFactor,
      c.ct,
      d.target,
      d.phaseEnabled,
      d.powerPhase,
      d.powerFactor,
      d.ct,
      r.updatedAt,
    ];
    lines.push(vals.map(esc).join(","));
  }

  return lines.join("\n");
}

function downloadText(filename: string, content: string) {
  const blob = new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}


// ===== API Gateway 連携（Login.tsx / SensorDataPage.tsx と同じ「try/catch + state更新」形式） =====
type ApiCircuit = {
  target?: CircuitTarget | boolean | string;
  phaseSelectEnabled?: boolean;
  powerPhase?: Phase | string;
  powerFactor?: number | string;
  ctConnection?: CT | string;
  installationName?: string;
  equipmentName?: string;
};

type ApiSensorItem = {
  facilitySensorId: string;
  facilityId: string;
  facilityName: string;
  areaId: string;
  areaName: string;
  lineId: string;
  lineName: string;
  sensorId: string;
  modelId: string;
  deviceName: string;
  measurementMode: MeasurementMode;
  frequency: Frequency;
  circuits: { A: ApiCircuit; B: ApiCircuit; C: ApiCircuit; D: ApiCircuit };
  version?: number;
  createdAt?: string;
  updatedAt?: string;
};

type ApiMastersEntity = {
  orgId: string;
  resourceId: string;
  entityType: "FACTORY" | "AREA" | "LINE" | string;
  name: string;
  factoryId?: string;
  areaId?: string;
  lineId?: string;
  parentResourceId?: string;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  description?: string;
};

type PlainFacility = { facilityId?: string; facilityName?: string; name?: string };
type PlainArea = { facilityId?: string; areaId?: string; areaName?: string; name?: string };
type PlainLine = { facilityId?: string; areaId?: string; lineId?: string; lineName?: string; name?: string };
type PlainEquipment = {
  facilityId?: string;
  areaId?: string;
  lineId?: string;
  equipmentId?: string;
  equipmentName?: string;
  name?: string;
};

type ApiMastersResponse =
  | {
      data?: {
        items?: ApiMastersEntity[];
        factories?: ApiMastersEntity[];
        facilities?: PlainFacility[];
        areas?: ApiMastersEntity[] | PlainArea[];
        lines?: ApiMastersEntity[] | PlainLine[];
        equipments?: ApiMastersEntity[] | PlainEquipment[];
      };
      items?: ApiMastersEntity[];
      factories?: ApiMastersEntity[];
      facilities?: PlainFacility[];
      areas?: ApiMastersEntity[] | PlainArea[];
      lines?: ApiMastersEntity[] | PlainLine[];
      equipments?: ApiMastersEntity[] | PlainEquipment[];
    }
  | ApiMastersEntity[];

function getAuthToken(): string {
  // Login は authTokens キーに保存するため、それを優先して読む
  const tokens = loadTokens();
  const fromAuthStore = tokens?.accessToken || tokens?.idToken || "";
  if (fromAuthStore) return fromAuthStore;
  // 旧形式キーの後方互換
  const access = localStorage.getItem("accessToken") || "";
  const idt = localStorage.getItem("idToken") || "";
  const legacy = localStorage.getItem("token") || "";
  return access || idt || legacy;
}

const API_BASE = ((import.meta as any).env?.VITE_API_BASE_URL ?? (import.meta as any).env?.VITE_API_BASE ?? "") as string;

function buildUrl(path: string) {
  const base = String(API_BASE || "").replace(/\/$/, "");
  const p = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base}${p}` : p;
}

async function apiGet<T>(path: string): Promise<T> {
  const token = getAuthToken();
  const res = await fetch(buildUrl(path), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}

async function apiPost<T>(path: string, body: any): Promise<T> {
  const token = getAuthToken();
  const res = await fetch(buildUrl(path), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}

async function apiPut<T>(path: string, body: any): Promise<T> {
  const token = getAuthToken();
  const res = await fetch(buildUrl(path), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`PUT ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}

async function apiDelete(path: string): Promise<void> {
  const token = getAuthToken();
  const res = await fetch(buildUrl(path), {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) throw new Error(`DELETE ${path} failed: ${res.status}`);
}

function parseIdsFromResourceId(resourceId: string) {
  // 例: FACTORY#F001 / FACTORY#F001#AREA#A001 / FACTORY#F001#AREA#A001#LINE#L001
  const s = String(resourceId || "");
  const get = (key: string) => {
    const m = s.match(new RegExp(`${key}#([^#]+)`));
    return m?.[1] ?? "";
  };
  return {
    facilityId: get("FACTORY") || "",
    areaId: get("AREA") || "",
    lineId: get("LINE") || "",
  };
}

function normalizeMasters(resp: ApiMastersResponse): { facilities: Facility[]; areas: Area[]; lines: Line[]; equipments: EquipmentMaster[] } {
  const src: ApiMastersResponse =
    !Array.isArray(resp) && resp && typeof resp === "object" && (resp as any).data
      ? ((resp as any).data as ApiMastersResponse)
      : resp;
  const srcObj = Array.isArray(src) ? null : src;
  const items: ApiMastersEntity[] = Array.isArray(resp)
    ? resp
    : (srcObj?.items as ApiMastersEntity[]) ??
      [
        ...((srcObj?.factories as ApiMastersEntity[]) ?? []),
        ...((srcObj?.areas as ApiMastersEntity[]) ?? []),
        ...((srcObj?.lines as ApiMastersEntity[]) ?? []),
      ];

  const facilities: Facility[] = [];
  const areas: Area[] = [];
  const lines: Line[] = [];
  const equipments: EquipmentMaster[] = [];

  for (const it of items) {
    const ids = parseIdsFromResourceId(it.resourceId);
    if (it.entityType === "FACTORY") {
      const facilityId = it.factoryId || ids.facilityId || "";
      if (!facilityId) continue;
      facilities.push({ facilityId, facilityName: it.name });
    } else if (it.entityType === "AREA") {
      const facilityId = it.factoryId || ids.facilityId || "";
      const areaId = it.areaId || ids.areaId || "";
      if (!facilityId || !areaId) continue;
      areas.push({ facilityId, areaId, areaName: it.name });
    } else if (it.entityType === "LINE") {
      const facilityId = it.factoryId || ids.facilityId || "";
      const areaId = it.areaId || ids.areaId || "";
      const lineId = it.lineId || ids.lineId || "";
      if (!facilityId || !areaId || !lineId) continue;
      lines.push({ facilityId, areaId, lineId, lineName: it.name });
    } else if (it.entityType === "EQUIPMENT") {
      const facilityId = it.factoryId || ids.facilityId || "";
      const areaId = it.areaId || ids.areaId || "";
      const lineId = it.lineId || ids.lineId || "";
      if (!facilityId || !areaId || !lineId) continue;
      equipments.push({
        facilityId,
        areaId,
        lineId,
        equipmentId: it.resourceId || `${facilityId}#${areaId}#${lineId}#${it.name}`,
        equipmentName: it.name,
      });
    }
  }

  // current backend (/sensors/masters) plain format fallback
  if (srcObj) {
    const plainFacilities = (srcObj.facilities as PlainFacility[]) ?? [];
    const plainAreas = (srcObj.areas as PlainArea[]) ?? [];
    const plainLines = (srcObj.lines as PlainLine[]) ?? [];
    const plainEquipments = (srcObj.equipments as PlainEquipment[]) ?? [];

    for (const f of plainFacilities) {
      const facilityId = String(f.facilityId || "").trim();
      const facilityName = String(f.facilityName || f.name || "").trim();
      if (!facilityId) continue;
      facilities.push({ facilityId, facilityName: facilityName || facilityId });
    }
    for (const a of plainAreas) {
      const facilityId = String(a.facilityId || "").trim();
      const areaId = String(a.areaId || "").trim();
      const areaName = String(a.areaName || a.name || "").trim();
      if (!facilityId || !areaId) continue;
      areas.push({ facilityId, areaId, areaName: areaName || areaId });
    }
    for (const l of plainLines) {
      const facilityId = String(l.facilityId || "").trim();
      const areaId = String(l.areaId || "").trim();
      const lineId = String(l.lineId || "").trim();
      const lineName = String(l.lineName || l.name || "").trim();
      if (!facilityId || !areaId || !lineId) continue;
      lines.push({ facilityId, areaId, lineId, lineName: lineName || lineId });
    }
    for (const e of plainEquipments) {
      const facilityId = String(e.facilityId || "").trim();
      const areaId = String(e.areaId || "").trim();
      const lineId = String(e.lineId || "").trim();
      const equipmentId = String(e.equipmentId || "").trim();
      const equipmentName = String(e.equipmentName || e.name || "").trim();
      if (!facilityId || !areaId || !lineId || !equipmentName) continue;
      equipments.push({
        facilityId,
        areaId,
        lineId,
        equipmentId: equipmentId || `${facilityId}#${areaId}#${lineId}#${equipmentName}`,
        equipmentName,
      });
    }
  }

  // 重複排除
  const uniq = <T,>(arr: T[], keyFn: (x: T) => string) => {
    const m = new Map<string, T>();
    for (const x of arr) m.set(keyFn(x), x);
    return Array.from(m.values());
  };

  return {
    facilities: uniq(facilities, (x) => x.facilityId),
    areas: uniq(areas, (x) => `${x.facilityId}|${x.areaId}`),
    lines: uniq(lines, (x) => `${x.facilityId}|${x.areaId}|${x.lineId}`),
    equipments: uniq(equipments, (x) => `${x.facilityId}|${x.areaId}|${x.lineId}|${x.equipmentId}|${x.equipmentName}`),
  };
}

function isoToLike(s?: string): string {
  if (!s) return nowLike();
  // 2026-02-04T09:00:00+09:00 → 2026-02-04 09:00
  const m = String(s).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (m) return `${m[1]} ${m[2]}`;
  return s.replace("T", " ").slice(0, 16);
}

function normalizeCircuitTarget(v: unknown): CircuitTarget {
  if (v === "THREE_PHASE_3WIRE" || v === "SINGLE_PHASE_3WIRE" || v === "SINGLE_PHASE_2WIRE") {
    return v;
  }
  // 旧データ/BOOL互換: true/false や未定義は既定値へ寄せる
  return "THREE_PHASE_3WIRE";
}

function normalizePhase(v: unknown, target: CircuitTarget): Phase {
  const allowed = PHASE_OPTIONS[target];
  const s = String(v ?? "") as Phase;
  return allowed.includes(s) ? s : allowed[0];
}

function normalizeCt(v: unknown): CT {
  const s = String(v ?? "") as CT;
  return CT_OPTIONS.includes(s) ? s : "600A";
}

function apiToRow(it: ApiSensorItem): SensorRow {
  const conv = (c: ApiCircuit): Circuit => ({
    target: (() => {
      const t = normalizeCircuitTarget(c.target);
      return t;
    })(),
    phaseEnabled: typeof c.phaseSelectEnabled === "boolean" ? c.phaseSelectEnabled : !!c.target,
    powerPhase: normalizePhase(c.powerPhase, normalizeCircuitTarget(c.target)),
    powerFactor: clampPF(Number(c.powerFactor ?? 0)),
    ct: normalizeCt(c.ctConnection),
    installationName: String(c.installationName || c.equipmentName || "").trim(),
  });

  return {
    facilitySensorId: it.facilitySensorId,
    facilityId: it.facilityId,
    facilityName: it.facilityName,
    areaId: it.areaId,
    areaName: it.areaName,
    lineId: it.lineId,
    lineName: it.lineName,
    modelId: it.modelId,
    sensorId: it.sensorId,
    deviceName: it.deviceName,
    measurementMode: it.measurementMode,
    frequency: it.frequency,
    updatedAt: isoToLike(it.updatedAt),
    circuits: {
      A: conv(it.circuits.A),
      B: conv(it.circuits.B),
      C: conv(it.circuits.C),
      D: conv(it.circuits.D),
    },
  };
}

function rowToApi(r: SensorRow): ApiSensorItem {
  const conv = (c: Circuit): ApiCircuit => ({
    target: c.target,
    phaseSelectEnabled: !!c.phaseEnabled,
    powerPhase: c.powerPhase,
    powerFactor: clampPF(Number(c.powerFactor)),
    ctConnection: c.ct,
    installationName: c.installationName.trim(),
  });

  return {
    facilitySensorId: r.facilitySensorId,
    facilityId: r.facilityId,
    facilityName: r.facilityName,
    areaId: r.areaId,
    areaName: r.areaName,
    lineId: r.lineId,
    lineName: r.lineName,
    sensorId: r.sensorId,
    modelId: r.modelId,
    deviceName: r.deviceName,
    measurementMode: r.measurementMode,
    frequency: r.frequency,
    circuits: {
      A: conv(r.circuits.A),
      B: conv(r.circuits.B),
      C: conv(r.circuits.C),
      D: conv(r.circuits.D),
    },
    version: 1,
    updatedAt: new Date().toISOString(),
  };
}

async function fetchMastersApi(): Promise<{ facilities: Facility[]; areas: Area[]; lines: Line[]; equipments: EquipmentMaster[] }> {
  const resp = await apiGet<any>("/sensors/masters");
  const payload = Array.isArray(resp) ? resp : (resp?.data ?? resp);
  return normalizeMasters(payload as ApiMastersResponse);
}

async function searchSensorsApi(params: {
  facilityId?: string;
  areaId?: string;
  lineId?: string;
  facilityName?: string;
  areaName?: string;
  lineName?: string;
  sensorId?: string;
  deviceName?: string;
}) {
  const resp = await apiPost<{ items?: ApiSensorItem[]; data?: ApiSensorItem[] | { items?: ApiSensorItem[] } }>("/sensors/search", params);
  const data = resp?.data;
  const items = (
    (Array.isArray(resp?.items) ? resp.items : undefined) ??
    (Array.isArray(data) ? data : undefined) ??
    (Array.isArray((data as { items?: ApiSensorItem[] } | undefined)?.items)
      ? (data as { items?: ApiSensorItem[] }).items
      : undefined) ??
    []
  ) as ApiSensorItem[];
  return items.map(apiToRow);
}

async function createSensorApi(item: SensorRow) {
  const payload = rowToApi(item);
  await apiPost("/sensors", payload);
}

async function updateSensorApi(item: SensorRow) {
  const payload = rowToApi(item);
  const id = encodeURIComponent(item.sensorId);
  await apiPut(`/sensors/${id}`, payload);
}

async function deleteSensorApi(sensorId: string) {
  const id = encodeURIComponent(sensorId);
  await apiDelete(`/sensors/${id}`);
}

// ===== CSV 一括登録（指定ヘッダー） =====
const BULK_HEADERS = [
  "facilitySensorId","facilityId","facilityName","areaId","areaName","lineId","lineName","sensorId","modelId","measurementMode","frequency",
  "circuitA_installationName","circuitA_target","circuitA_phaseSelectEnabled","circuitA_powerPhase","circuitA_powerFactor","circuitA_ctConnection",
  "circuitB_installationName","circuitB_target","circuitB_phaseSelectEnabled","circuitB_powerPhase","circuitB_powerFactor","circuitB_ctConnection",
  "circuitC_installationName","circuitC_target","circuitC_phaseSelectEnabled","circuitC_powerPhase","circuitC_powerFactor","circuitC_ctConnection",
  "circuitD_installationName","circuitD_target","circuitD_phaseSelectEnabled","circuitD_powerPhase","circuitD_powerFactor","circuitD_ctConnection",
] as const;

function parseCsvLoose(text: string) {
  // 最低限のCSV（ダブルクォート対応）。複雑なCSVなら PapaParse 推奨だが、今回は依存追加なしで対応。
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const parseLine = (line: string) => {
    const out: string[] = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' ) {
        if (inQ && line[i+1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === "," && !inQ) {
        out.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out.map((s) => s.trim());
  };
  const header = parseLine(lines[0]).map((h) => h.replace(/^"|"$/g, ""));
  const rows = lines.slice(1).map((l) => {
    const cols = parseLine(l);
    const obj: Record<string, string> = {};
    header.forEach((h, idx) => (obj[h] = (cols[idx] ?? "").replace(/^"|"$/g, "")));
    return obj;
  });
  return { header, rows };
}

function ensureBulkHeader(header: string[]) {
  if (header.length !== BULK_HEADERS.length) return false;
  for (let i = 0; i < BULK_HEADERS.length; i++) {
    if (header[i] !== BULK_HEADERS[i]) return false;
  }
  return true;
}

function csvRowToSensorRow(row: Record<string, string>): SensorRow {
  const toBool = (v: string) => String(v).toLowerCase() === "true";
  const toNum = (v: string) => Number(v);

  const mk = (prefix: "A"|"B"|"C"|"D"): Circuit => {
    const target = row[`circuit${prefix}_target`] as CircuitTarget;
    const installationName = (row[`circuit${prefix}_installationName`] ?? "").trim();
    const phaseEnabled = toBool(row[`circuit${prefix}_phaseSelectEnabled`]);
    const powerPhase = row[`circuit${prefix}_powerPhase`] as Phase;
    const powerFactor = clampPF(toNum(row[`circuit${prefix}_powerFactor`]));
    const ct = row[`circuit${prefix}_ctConnection`] as CT;
    return { target, installationName, phaseEnabled, powerPhase, powerFactor, ct };
  };

  return {
    facilitySensorId: row["facilitySensorId"],
    facilityId: row["facilityId"],
    facilityName: row["facilityName"],
    areaId: row["areaId"],
    areaName: row["areaName"],
    lineId: row["lineId"],
    lineName: row["lineName"],
    modelId: row["modelId"],
    sensorId: row["sensorId"],
    deviceName: (row["circuitA_installationName"] || "").trim(),
    measurementMode: (row["measurementMode"] as MeasurementMode) || "DETAIL",
    frequency: (row["frequency"] as Frequency) || "50Hz",
    updatedAt: nowLike(),
    circuits: { A: mk("A"), B: mk("B"), C: mk("C"), D: mk("D") },
  };
}

function validateRowForBulk(r: SensorRow) {
  const required: Array<[string, string]> = [
    ["facilitySensorId", r.facilitySensorId],
    ["facilityId", r.facilityId],
    ["facilityName", r.facilityName],
    ["areaId", r.areaId],
    ["areaName", r.areaName],
    ["lineId", r.lineId],
    ["lineName", r.lineName],
    ["sensorId", r.sensorId],
    ["modelId", r.modelId],
    ["measurementMode", r.measurementMode],
    ["frequency", r.frequency],
  ];
  // 設置場所名は「電源相選択有効=true」の回路のみ必須
  if (r.circuits.A.phaseEnabled) required.push(["circuitA_installationName", r.circuits.A.installationName]);
  if (r.circuits.B.phaseEnabled) required.push(["circuitB_installationName", r.circuits.B.installationName]);
  if (r.circuits.C.phaseEnabled) required.push(["circuitC_installationName", r.circuits.C.installationName]);
  if (r.circuits.D.phaseEnabled) required.push(["circuitD_installationName", r.circuits.D.installationName]);
  const missing = required.filter(([, v]) => !String(v ?? "").trim()).map(([k]) => k);
  if (missing.length) throw new Error(`必須項目不足: ${missing.join(", ")}`);

  const pf = [r.circuits.A.powerFactor, r.circuits.B.powerFactor, r.circuits.C.powerFactor, r.circuits.D.powerFactor];
  if (pf.some((x) => x < 0 || x > 100 || Number.isNaN(x))) throw new Error("力率は0〜100です");
}


// 本実装：ページアクセス時にAPI呼び出し→キャッシュ
async function fetchMastersDummy(): Promise<{ facilities: Facility[]; areas: Area[]; lines: Line[]; equipments: EquipmentMaster[] }> {
  // 既存コードの関数名は保持し、内部だけ API 連携に切り替える（レイアウト変更なし）
  return await fetchMastersApi();
}

export default function SensorManagerPage() {
  // masters cached
  const [mastersLoaded, setMastersLoaded] = useState(false);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [equipments, setEquipments] = useState<EquipmentMaster[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const m = await fetchMastersDummy();
        setFacilities(m.facilities);
        setAreas(m.areas);
        setLines(m.lines);
        setEquipments(m.equipments || []);
      } catch (e) {
        console.error("fetch masters failed:", e);
      } finally {
        setMastersLoaded(true);
      }
    })();
  }, []);

  // search inputs
  const [qFacilityName, setQFacilityName] = useState("");
  const [qAreaName, setQAreaName] = useState("");
  const [qLineName, setQLineName] = useState("");
  const [qSensorId, setQSensorId] = useState("");
  const [qDeviceName, setQDeviceName] = useState("");

  const [rows, setRows] = useState<SensorRow[]>([]); // default 0件
  const [optionRows, setOptionRows] = useState<SensorRow[]>([]);
  const [searchError, setSearchError] = useState("");
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [csvError, setCsvError] = useState("");

function onBulkClick() {
  setCsvModalOpen(true);
  setCsvText("");
  setCsvError("");
}

async function applyBulkText(text: string) {
  try {
    const { header, rows: csvRows } = parseCsvLoose(text);

    if (!ensureBulkHeader(header)) {
      throw new Error("CSVヘッダーが指定フォーマットと一致しません。");
    }

    const items = csvRows.map(csvRowToSensorRow);
    items.forEach(validateRowForBulk);

    // 既存データがある場合は上書き（TSX側は PUT を使用）
    for (const it of items) {
      await updateSensorApi(it);
    }

    window.alert(`CSV一括登録が完了しました（${items.length}件）`);
    setCsvModalOpen(false);
    await onSearch();
  } catch (e: any) {
    console.error("bulk upload failed:", e);
    setCsvError(e?.message || "CSV一括登録に失敗しました。");
  }
}

  // 一覧の反映は「検索」ボタン押下時のAPI結果のみ
  const filteredRows = useMemo(() => rows, [rows]);

  const sensorIdSearchOptions = useMemo(() => {
    return Array.from(new Set(optionRows.map((r) => r.sensorId).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  }, [optionRows]);

  // master option filtering + partial search
  const facilityNameOptions = useMemo(() => {
    const q = qFacilityName.trim();
    const list = facilities.map((x) => x.facilityName);
    if (!q) return Array.from(new Set(list));
    return Array.from(new Set(list.filter((n) => n.includes(q))));
  }, [facilities, qFacilityName]);

  const selectedFacilityId = useMemo(() => {
    const hit = facilities.find((f) => f.facilityName === qFacilityName.trim());
    return hit?.facilityId ?? "";
  }, [facilities, qFacilityName]);

  const areaNameOptions = useMemo(() => {
    let list = areas;
    if (selectedFacilityId) list = list.filter((a) => a.facilityId === selectedFacilityId);
    const names = list.map((a) => a.areaName);
    const q = qAreaName.trim();
    if (!q) return Array.from(new Set(names));
    return Array.from(new Set(names.filter((n) => n.includes(q))));
  }, [areas, selectedFacilityId, qAreaName]);

  const selectedAreaId = useMemo(() => {
    const hit = areas.find(
      (a) => a.areaName === qAreaName.trim() && (!selectedFacilityId || a.facilityId === selectedFacilityId)
    );
    return hit?.areaId ?? "";
  }, [areas, qAreaName, selectedFacilityId]);

  const lineNameOptions = useMemo(() => {
    let list = lines;
    if (selectedFacilityId) list = list.filter((l) => l.facilityId === selectedFacilityId);
    if (selectedAreaId) list = list.filter((l) => l.areaId === selectedAreaId);
    const names = list.map((l) => l.lineName);
    const q = qLineName.trim();
    if (!q) return Array.from(new Set(names));
    return Array.from(new Set(names.filter((n) => n.includes(q))));
  }, [lines, selectedFacilityId, selectedAreaId, qLineName]);

  const selectedLineId = useMemo(() => {
    const hit = lines.find(
      (l) =>
        l.lineName === qLineName.trim() &&
        (!selectedFacilityId || l.facilityId === selectedFacilityId) &&
        (!selectedAreaId || l.areaId === selectedAreaId),
    );
    return hit?.lineId ?? "";
  }, [lines, qLineName, selectedFacilityId, selectedAreaId]);

  const equipmentNameOptions = useMemo(() => {
    const qSensor = qSensorId.trim().toLowerCase();
    const optionRowsFiltered = qSensor
      ? optionRows.filter((r) => r.sensorId.toLowerCase().includes(qSensor))
      : optionRows;
    const fromMaster = equipments
      .filter((e) => (!selectedFacilityId || e.facilityId === selectedFacilityId))
      .filter((e) => (!selectedAreaId || e.areaId === selectedAreaId))
      .filter((e) => (!selectedLineId || e.lineId === selectedLineId))
      .map((e) => e.equipmentName)
      .filter(Boolean);
    const fromRows = optionRowsFiltered.flatMap((r) => [
      r.circuits.A.installationName,
      r.circuits.B.installationName,
      r.circuits.C.installationName,
      r.circuits.D.installationName,
    ]).filter(Boolean);
    return Array.from(new Set([...fromMaster, ...fromRows])).sort((a, b) => a.localeCompare(b));
  }, [equipments, selectedFacilityId, selectedAreaId, selectedLineId, optionRows, qSensorId]);

  useEffect(() => {
    const loadOptionRows = async () => {
      if (!selectedFacilityId) {
        setOptionRows([]);
        return;
      }
      try {
        const data = await searchSensorsApi({
          facilityId: selectedFacilityId,
          areaId: selectedAreaId || undefined,
          lineId: selectedLineId || undefined,
        });
        setOptionRows(data);
      } catch (e) {
        console.error("fetch option rows failed:", e);
        setOptionRows([]);
      }
    };
    loadOptionRows();
  }, [selectedFacilityId, selectedAreaId, selectedLineId]);

  function onClear() {
    setQFacilityName("");
    setQAreaName("");
    setQLineName("");
    setQSensorId("");
    setQDeviceName("");
    setSearchError("");
  }

  async function onSearch() {
    if (!selectedFacilityId) {
      setSearchError("工場名は必須です。候補から選択してください。");
      return;
    }
    setSearchError("");
    // 検索条件で API 呼び出し → rows を更新（一覧のレイアウトは変更しない）
    try {
      setLoadingMessage("センサー一覧を取得しています...");
      const data = await searchSensorsApi({
        facilityId: selectedFacilityId,
        areaId: selectedAreaId || undefined,
        lineId: selectedLineId || undefined,
        facilityName: qFacilityName.trim() || undefined,
        areaName: qAreaName.trim() || undefined,
        lineName: qLineName.trim() || undefined,
        sensorId: qSensorId.trim() || undefined,
        deviceName: qDeviceName.trim() || undefined,
      });
      setRows(data);
    } catch (e) {
      console.error("search sensors failed:", e);
      setSearchError("センサー一覧の取得に失敗しました。");
    } finally {
      setLoadingMessage(null);
    }
  }

  function onExportCsv() {
    downloadText("sensor-settings.csv", toCsv(filteredRows));
  }

  // modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SensorRow | null>(null);

  // basic info order: 工場名, エリア名 / ライン名, 型番 / センサーID
  const [mFacilityName, setMFacilityName] = useState("");
  const [mAreaName, setMAreaName] = useState("");
  const [mLineName, setMLineName] = useState("");
  const [mModelId, setMModelId] = useState("");
  const [mSensorId, setMSensorId] = useState("");

  const [mMeasurementMode, setMMeasurementMode] = useState<MeasurementMode>("DETAIL");
  const [mFrequency, setMFrequency] = useState<Frequency>("50Hz");

  const [abTarget, setAbTarget] = useState<CircuitTarget>("THREE_PHASE_3WIRE");
  const [cdTarget, setCdTarget] = useState<CircuitTarget>("THREE_PHASE_3WIRE");
  const [a, setA] = useState<Circuit>(() => makeDefaultCircuit("THREE_PHASE_3WIRE"));
  const [b, setB] = useState<Circuit>(() => makeDefaultCircuit("THREE_PHASE_3WIRE"));
  const [c, setC] = useState<Circuit>(() => makeDefaultCircuit("THREE_PHASE_3WIRE"));
  const [d, setD] = useState<Circuit>(() => makeDefaultCircuit("THREE_PHASE_3WIRE"));

  const [abError, setAbError] = useState<string>("");
  const [cdError, setCdError] = useState<string>("");

  function openNew() {
    setEditing(null);
    setMFacilityName("");
    setMAreaName("");
    setMLineName("");
    setMModelId("");
    setMSensorId("");
    setMMeasurementMode("DETAIL");
    setMFrequency("50Hz");

    setAbTarget("THREE_PHASE_3WIRE");
    setCdTarget("THREE_PHASE_3WIRE");
    const a0 = makeDefaultCircuit("THREE_PHASE_3WIRE");
    const c0 = makeDefaultCircuit("THREE_PHASE_3WIRE");
    setA(a0);
    setB({ ...a0 });
    setC(c0);
    setD({ ...c0 });
    setAbError("");
    setCdError("");
    setModalOpen(true);
  }

  function openEdit(row: SensorRow) {
    setEditing(row);
    setMFacilityName(row.facilityName);
    setMAreaName(row.areaName);
    setMLineName(row.lineName);
    setMModelId(row.modelId);
    setMSensorId(row.sensorId);
    setMMeasurementMode(row.measurementMode);
    setMFrequency(row.frequency);

    const abTargetNext = normalizeCircuitTarget(row.circuits.A.target);
    const cdTargetNext = normalizeCircuitTarget(row.circuits.C.target);
    setAbTarget(abTargetNext);
    setCdTarget(cdTargetNext);
    setA({
      ...row.circuits.A,
      target: abTargetNext,
      powerPhase: normalizePhase(row.circuits.A.powerPhase, abTargetNext),
      ct: normalizeCt(row.circuits.A.ct),
      powerFactor: clampPF(Number(row.circuits.A.powerFactor)),
    });
    setB({
      ...row.circuits.B,
      target: abTargetNext,
      powerPhase: normalizePhase(row.circuits.B.powerPhase, abTargetNext),
      ct: normalizeCt(row.circuits.B.ct),
      powerFactor: clampPF(Number(row.circuits.B.powerFactor)),
    });
    setC({
      ...row.circuits.C,
      target: cdTargetNext,
      powerPhase: normalizePhase(row.circuits.C.powerPhase, cdTargetNext),
      ct: normalizeCt(row.circuits.C.ct),
      powerFactor: clampPF(Number(row.circuits.C.powerFactor)),
    });
    setD({
      ...row.circuits.D,
      target: cdTargetNext,
      powerPhase: normalizePhase(row.circuits.D.powerPhase, cdTargetNext),
      ct: normalizeCt(row.circuits.D.ct),
      powerFactor: clampPF(Number(row.circuits.D.powerFactor)),
    });
    setAbError("");
    setCdError("");
    setModalOpen(true);
  }

  // dependency apply
  useEffect(() => {
    const aNext: Circuit = { ...a, target: abTarget };
    if (!PHASE_OPTIONS[abTarget].includes(aNext.powerPhase)) aNext.powerPhase = PHASE_OPTIONS[abTarget][0];
    if (!CT_OPTIONS.includes(aNext.ct)) aNext.ct = "600A";
    setA(aNext);

    const dep = DEP_RULE[abTarget];
    if (dep === "AUTO") {
      setB((prev) => ({ ...prev, target: abTarget, powerPhase: aNext.powerPhase, ct: aNext.ct }));
    } else {
      setB((prev) => {
        const next = { ...prev, target: abTarget };
        if (!dep.includes(next.powerPhase)) next.powerPhase = dep[0];
        return next;
      });
    }
    setAbError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abTarget]);

  useEffect(() => {
    if (DEP_RULE[abTarget] !== "AUTO") return;
    setB((prev) => ({ ...prev, powerPhase: a.powerPhase, ct: a.ct }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.powerPhase, a.ct]);

  useEffect(() => {
    const cNext: Circuit = { ...c, target: cdTarget };
    if (!PHASE_OPTIONS[cdTarget].includes(cNext.powerPhase)) cNext.powerPhase = PHASE_OPTIONS[cdTarget][0];
    if (!CT_OPTIONS.includes(cNext.ct)) cNext.ct = "600A";
    setC(cNext);

    const dep = DEP_RULE[cdTarget];
    if (dep === "AUTO") {
      setD((prev) => ({ ...prev, target: cdTarget, powerPhase: cNext.powerPhase, ct: cNext.ct }));
    } else {
      setD((prev) => {
        const next = { ...prev, target: cdTarget };
        if (!dep.includes(next.powerPhase)) next.powerPhase = dep[0];
        return next;
      });
    }
    setCdError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cdTarget]);

  useEffect(() => {
    if (DEP_RULE[cdTarget] !== "AUTO") return;
    setD((prev) => ({ ...prev, powerPhase: c.powerPhase, ct: c.ct }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.powerPhase, c.ct]);

  function resolveMasterIdsOrFallback() {
    const facilityHit = facilities.find((f) => f.facilityName === mFacilityName.trim());
    const facilityId = facilityHit?.facilityId ?? "FACXXX";

    const areaHit = areas.find((a) => a.areaName === mAreaName.trim() && (!facilityHit || a.facilityId === facilityId));
    const areaId = areaHit?.areaId ?? "AREA-XXX";

    const lineHit = lines.find(
      (l) =>
        l.lineName === mLineName.trim() &&
        (!facilityHit || l.facilityId === facilityId) &&
        (!areaHit || l.areaId === areaId)
    );
    const lineId = lineHit?.lineId ?? "LINE-XXX";

    return { facilityId, areaId, lineId };
  }

  const modalIds = useMemo(() => {
    const facilityHit = facilities.find((f) => f.facilityName === mFacilityName.trim());
    const facilityId = facilityHit?.facilityId ?? "";
    const areaHit = areas.find(
      (a) => a.areaName === mAreaName.trim() && (!facilityId || a.facilityId === facilityId),
    );
    const areaId = areaHit?.areaId ?? "";
    const lineHit = lines.find(
      (l) =>
        l.lineName === mLineName.trim() &&
        (!facilityId || l.facilityId === facilityId) &&
        (!areaId || l.areaId === areaId),
    );
    const lineId = lineHit?.lineId ?? "";
    return { facilityId, areaId, lineId };
  }, [facilities, areas, lines, mFacilityName, mAreaName, mLineName]);

  const modalInstallNameOptions = useMemo(() => {
    const fromMaster = equipments
      .filter((e) => (!modalIds.facilityId || e.facilityId === modalIds.facilityId))
      .filter((e) => (!modalIds.areaId || e.areaId === modalIds.areaId))
      .filter((e) => (!modalIds.lineId || e.lineId === modalIds.lineId))
      .map((e) => e.equipmentName)
      .filter(Boolean);
    const fromRows = rows
      .filter((r) => (!modalIds.facilityId || r.facilityId === modalIds.facilityId))
      .filter((r) => (!modalIds.areaId || r.areaId === modalIds.areaId))
      .filter((r) => (!modalIds.lineId || r.lineId === modalIds.lineId))
      .flatMap((r) => [
        r.circuits.A.installationName,
        r.circuits.B.installationName,
        r.circuits.C.installationName,
        r.circuits.D.installationName,
      ])
      .filter(Boolean);
    return Array.from(new Set([...fromMaster, ...fromRows])).sort((a, b) => a.localeCompare(b));
  }, [equipments, modalIds, rows]);

  async function onSave() {
    const required: Array<[string, string]> = [
      ["工場名", mFacilityName],
      ["エリア名", mAreaName],
      ["ライン名", mLineName],
      ["型番", mModelId],
      ["センサーID", mSensorId],
    ];
    // 設置場所名は「電源相選択有効=true」の回路のみ必須
    if (a.phaseEnabled) required.push(["回路A 設置場所名", a.installationName]);
    if (b.phaseEnabled) required.push(["回路B 設置場所名", b.installationName]);
    if (c.phaseEnabled) required.push(["回路C 設置場所名", c.installationName]);
    if (d.phaseEnabled) required.push(["回路D 設置場所名", d.installationName]);

    const missing = required.filter(([, v]) => !v.trim()).map(([k]) => k);
    if (missing.length) {
      setAbError(`必須項目を入力してください：${missing.join("、")}`);
      return;
    }

    const pfAll = [a.powerFactor, b.powerFactor, c.powerFactor, d.powerFactor];
    if (pfAll.some((x) => x < 0 || x > 100 || Number.isNaN(x))) {
      setAbError("力率は0〜100で入力してください。");
      setCdError("力率は0〜100で入力してください。");
      return;
    }

    const depAB = DEP_RULE[abTarget];
    const depCD = DEP_RULE[cdTarget];

    const aFixed = { ...a, target: abTarget, powerFactor: clampPF(a.powerFactor) };
    let bFixed = { ...b, target: abTarget, powerFactor: clampPF(b.powerFactor) };
    if (depAB === "AUTO") bFixed = { ...bFixed, powerPhase: aFixed.powerPhase, ct: aFixed.ct };

    const cFixed = { ...c, target: cdTarget, powerFactor: clampPF(c.powerFactor) };
    let dFixed = { ...d, target: cdTarget, powerFactor: clampPF(d.powerFactor) };
    if (depCD === "AUTO") dFixed = { ...dFixed, powerPhase: cFixed.powerPhase, ct: cFixed.ct };

    const { facilityId, areaId, lineId } = resolveMasterIdsOrFallback();
    const facilitySensorId = `${facilityId}-${mSensorId.trim()}`;

    const next: SensorRow = {
      facilitySensorId,
      facilityId,
      facilityName: mFacilityName.trim(),
      areaId,
      areaName: mAreaName.trim(),
      lineId,
      lineName: mLineName.trim(),
      modelId: mModelId.trim(),
      sensorId: mSensorId.trim(),
      // 互換のため代表値を残す（UI上は回路ごとの設置場所名を使用）
      deviceName: aFixed.installationName.trim(),
      measurementMode: mMeasurementMode,
      frequency: mFrequency,
      updatedAt: nowLike(),
      circuits: { A: aFixed, B: bFixed, C: cFixed, D: dFixed },
    };

try {
  setLoadingMessage(editing ? "センサー設定を更新しています..." : "センサー設定を登録しています...");
  if (editing) {
    await updateSensorApi(next);
  } else {
    await createSensorApi(next);
  }
  setModalOpen(false);

  // 保存後、現在の検索条件で一覧を更新
  await onSearch();
} catch (e) {
  console.error("save sensor failed:", e);
  setAbError("登録/更新に失敗しました（詳細はログを確認してください）。");
} finally {
  setLoadingMessage(null);
}
  }

  async function onDelete(row: SensorRow) {
    if (!window.confirm("削除しますか？")) return;

    try {
      await deleteSensorApi(row.sensorId);
      await onSearch();
    } catch (e) {
      console.error("delete sensor failed:", e);
      window.alert("削除に失敗しました（詳細はログを確認してください）。");
    }
  }

  return (
    <div className="smPage">
      <h1 className="smH1">【稼働中】センサーマスタ管理</h1>

      <section className="smCard">
        <div className="smCardTitleRow">
          <div className="smCardTitle">検索</div>
          <div className="smCardHint">
            {mastersLoaded
              ? `マスタ取得済（工場:${facilities.length} / エリア:${areas.length} / ライン:${lines.length}）`
              : "マスタ読込中..."}
          </div>
        </div>

        <div className="smFiltersGrid3">
          <div className="smField smCombo">
            <label>工場名（facilityName）<span className="smReq">*</span></label>
            <input
              list="smFacilityList"
              value={qFacilityName}
              onChange={(e) => setQFacilityName(e.target.value)}
              placeholder="例：第一工場（入力で絞り込み）"
            />
            <small>▼</small>
            <datalist id="smFacilityList">
              {facilityNameOptions.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </div>

          <div className="smField smCombo">
            <label>エリア名（areaName）</label>
            <select value={qAreaName} onChange={(e) => setQAreaName(e.target.value)}>
              <option value="">すべて</option>
              {areaNameOptions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="smField smCombo">
            <label>ライン名（lineName）</label>
            <select value={qLineName} onChange={(e) => setQLineName(e.target.value)}>
              <option value="">すべて</option>
              {lineNameOptions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="smFiltersGrid3">
          <div className="smField">
            <label>センサーID</label>
            <input
              list="smSensorIdList"
              value={qSensorId}
              onChange={(e) => setQSensorId(e.target.value)}
              placeholder="例：SENSOR-0001"
            />
            <datalist id="smSensorIdList">
              {sensorIdSearchOptions.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </div>
          <div className="smField">
            <label>設置場所名（A/B/C/D）</label>
            <input
              list="smInstallNameSearchList"
              value={qDeviceName}
              onChange={(e) => setQDeviceName(e.target.value)}
              placeholder="例：Aライン主盤"
            />
            <datalist id="smInstallNameSearchList">
              {equipmentNameOptions.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </div>
          <div />
        </div>

        {/* 添付2枚目のように右寄せ */}
        <div className="smFiltersActions">
          {searchError ? <div className="smError">{searchError}</div> : null}
          <button className="smBtn smBtnSecondary" type="button" onClick={onClear}>
            クリア
          </button>
          <button className="smBtn smBtnPrimary" type="button" onClick={onSearch}>
            検索
          </button>
        </div>
      </section>

      <div className="smBetweenToolbar">
        <button className="smBtn smBtnSecondary" type="button" onClick={onExportCsv}>
          CSV出力
        </button>
        <button className="smBtn smBtnPrimary" type="button" onClick={onBulkClick}>
          CSV一括登録
        </button>
        <button className="smBtn smBtnPrimary" type="button" onClick={openNew}>
          ＋ 新規登録
        </button>
      </div>

      <section>
        <h2 className="smSectionTitle">一覧</h2>
        <div className="smTableWrap">
          <table className="smTable">
            <thead>
              <tr>
                <th>工場名</th>
                <th>エリア</th>
                <th>ライン</th>
                <th>センサーID</th>
                <th>設置場所名（A/B/C/D）</th>
                <th>測定方式</th>
                <th>周波数</th>
                <th>更新日時</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="smEmpty">
                    （0件）ここに一覧が表示されます
                  </td>
                </tr>
              ) : (
                filteredRows.map((r) => (
                  <tr key={r.facilitySensorId}>
                    <td>{r.facilityName}</td>
                    <td>{r.areaName}</td>
                    <td>{r.lineName}</td>
                    <td>{r.sensorId}</td>
                    <td className="smInstallLinesCell">
                      <div>A: {r.circuits.A.installationName || "-"}</div>
                      <div>B: {r.circuits.B.installationName || "-"}</div>
                      <div>C: {r.circuits.C.installationName || "-"}</div>
                      <div>D: {r.circuits.D.installationName || "-"}</div>
                    </td>
                    <td>{r.measurementMode}</td>
                    <td>{r.frequency}</td>
                    <td>{r.updatedAt}</td>
                    <td>
                      <div className="smRowActions">
                        <button className="smBtn smBtnSecondary" type="button" onClick={() => openEdit(r)}>
                          編集
                        </button>
                        <button className="smBtn smBtnDanger" type="button" onClick={() => onDelete(r)}>
                          削除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Modal open={modalOpen} title="センサー登録／編集" onClose={() => setModalOpen(false)}>
            <div className="smModalBody">
              <div className="smFormGrid3">
                <div className="smField smCombo">
                  <label>
                    工場名（facilityName）<span className="smReq">*</span>
                  </label>
                  <input list="smFacilityListModal" value={mFacilityName} onChange={(e) => setMFacilityName(e.target.value)} />
                  <small>▼</small>
                  <datalist id="smFacilityListModal">
                    {facilities.map((x) => x.facilityName).map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </div>

                <div className="smField smCombo">
                  <label>
                    エリア名（areaName）<span className="smReq">*</span>
                  </label>
                  <input list="smAreaListModal" value={mAreaName} onChange={(e) => setMAreaName(e.target.value)} />
                  <small>▼</small>
                  <datalist id="smAreaListModal">
                    {areaNameOptions.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </div>

                <div className="smField smCombo">
                  <label>
                    ライン名（lineName）<span className="smReq">*</span>
                  </label>
                  <input list="smLineListModal" value={mLineName} onChange={(e) => setMLineName(e.target.value)} />
                  <small>▼</small>
                  <datalist id="smLineListModal">
                    {lineNameOptions.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </div>

                <div className="smField">
                  <label>
                    型番（modelId）<span className="smReq">*</span>
                  </label>
                  <input value={mModelId} onChange={(e) => setMModelId(e.target.value)} placeholder="例：MODEL-01" />
                </div>

                <div className="smField">
                  <label>
                    センサーID（sensorId）<span className="smReq">*</span>
                  </label>
                  <input value={mSensorId} onChange={(e) => setMSensorId(e.target.value)} placeholder="例：SENSOR-0001" />
                </div>

              </div>

              <hr className="smDivider" />

              <div className="smFormGrid3">
                <div className="smField">
                  <label>
                    測定方式<span className="smReq">*</span>
                  </label>
                  <select value={mMeasurementMode} onChange={(e) => setMMeasurementMode(e.target.value as MeasurementMode)}>
                    <option value="SIMPLE">簡易測定（SIMPLE）</option>
                    <option value="DETAIL">詳細測定（DETAIL）</option>
                  </select>
                </div>

                <div className="smField">
                  <label>
                    周波数<span className="smReq">*</span>
                  </label>
                  <select value={mFrequency} onChange={(e) => setMFrequency(e.target.value as Frequency)}>
                    <option value="50Hz">50Hz</option>
                    <option value="60Hz">60Hz</option>
                  </select>
                </div>

                <div className="smField smPillCell">
                  <div className="smPill">必須は「*」表示</div>
                </div>
              </div>

              <CircuitPairBlock
                title="回路A / 回路B 設定"
                leftLabel="回路A"
                rightLabel="回路B"
                target={abTarget}
                setTarget={setAbTarget}
                left={a}
                setLeft={setA}
                right={b}
                setRight={setB}
                depRule={DEP_RULE[abTarget]}
                depTextAuto="BはAに追従（相/CT）"
                depTextManual="Bは選択可（単相2線のみ）"
                error={abError}
                installationOptions={modalInstallNameOptions}
                listIdPrefix="smInstallAB"
              />

              <CircuitPairBlock
                title="回路C / 回路D 設定"
                leftLabel="回路C"
                rightLabel="回路D"
                target={cdTarget}
                setTarget={setCdTarget}
                left={c}
                setLeft={setC}
                right={d}
                setRight={setD}
                depRule={DEP_RULE[cdTarget]}
                depTextAuto="DはCに追従（相/CT）"
                depTextManual="Dは選択可（単相2線のみ）"
                error={cdError}
                installationOptions={modalInstallNameOptions}
                listIdPrefix="smInstallCD"
              />
            </div>

            <div className="smModalActions">
              <button className="smBtn smBtnSecondary" type="button" onClick={() => setModalOpen(false)}>
                キャンセル
              </button>
              <button className="smBtn smBtnPrimary" type="button" onClick={onSave}>
                {editing ? "更新" : "登録"}
              </button>
            </div>
      </Modal>

      {loadingMessage ? (
        <div className="smLoadingOverlay" role="status" aria-live="polite" aria-busy="true">
          <div className="smLoadingCard">
            <div className="smLoadingSpinner" />
            <div className="smLoadingText">{loadingMessage}</div>
          </div>
        </div>
      ) : null}

      {csvModalOpen && (
        <div className="smModalBackdrop" onMouseDown={(e) => e.target === e.currentTarget && setCsvModalOpen(false)}>
          <div className="smModal" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
            <div className="smModalHeader">
              <h3 className="smModalTitle">CSV一括登録</h3>
            </div>
            <div className="smModalBody">
              <div className="smField">
                <label>CSVファイル</label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const text = await file.text();
                      setCsvText(text);
                      setCsvError("");
                    } catch {
                      setCsvError("CSVファイルの読み込みに失敗しました。");
                    }
                  }}
                />
              </div>
              <div className="smField">
                <label>CSVテキスト</label>
                <div className="smCsvHelp" style={{ marginBottom: 8 }}>
                  ヘッダー: <code>{BULK_HEADERS.join(",")}</code>
                </div>
                <textarea
                  className="smCsvText"
                  value={csvText}
                  onChange={(e) => {
                    setCsvText(e.target.value);
                    setCsvError("");
                  }}
                />
              </div>
              {csvError ? <div className="smError">{csvError}</div> : null}
            </div>
            <div className="smModalActions">
              <button className="smBtn smBtnSecondary" type="button" onClick={() => setCsvModalOpen(false)}>
                キャンセル
              </button>
              <button className="smBtn smBtnPrimary" type="button" onClick={() => applyBulkText(csvText)}>
                一括追加実行
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CircuitPairBlock(props: {
  title: string;
  leftLabel: string;
  rightLabel: string;
  target: CircuitTarget;
  setTarget: (t: CircuitTarget) => void;
  left: Circuit;
  setLeft: React.Dispatch<React.SetStateAction<Circuit>>;
  right: Circuit;
  setRight: React.Dispatch<React.SetStateAction<Circuit>>;
  depRule: "AUTO" | Phase[];
  depTextAuto: string;
  depTextManual: string;
  error: string;
  installationOptions: string[];
  listIdPrefix: string;
}) {
  const { title, leftLabel, rightLabel, target, setTarget, left, setLeft, right, setRight, depRule, depTextAuto, depTextManual, error } =
    props;
  const { installationOptions, listIdPrefix } = props;

  const rightDisabled = depRule === "AUTO";
  const leftInactive = !left.phaseEnabled;
  const rightInactive = !right.phaseEnabled;
  const leftPhaseOptions = PHASE_OPTIONS[target];
  const rightPhaseOptions = depRule === "AUTO" ? [left.powerPhase] : depRule;

  return (
    <div className="smPairBlock">
      <div className="smPairHead">
        <h4>{title}</h4>
        <div className="smTargetSelect">
          <span className="smPill">
            計測対象<span className="smReq">*</span>
          </span>
          <div className="smSeg" role="tablist">
            <button type="button" className={target === "THREE_PHASE_3WIRE" ? "active" : ""} onClick={() => setTarget("THREE_PHASE_3WIRE")}>
              三相3線
            </button>
            <button type="button" className={target === "SINGLE_PHASE_3WIRE" ? "active" : ""} onClick={() => setTarget("SINGLE_PHASE_3WIRE")}>
              単相3線
            </button>
            <button type="button" className={target === "SINGLE_PHASE_2WIRE" ? "active" : ""} onClick={() => setTarget("SINGLE_PHASE_2WIRE")}>
              単相2線
            </button>
          </div>
          <span className="smPill">{rightDisabled ? depTextAuto : depTextManual}</span>
        </div>
      </div>

      <div className="smPairTable">
        <div className="smPairTableHeader">
          <div>項目</div>
          <div>{leftLabel}</div>
          <div>{rightLabel}</div>
        </div>

        <div className="smPairTableRow">
          <div className="smPairLabel">
            設置場所名<span className="smReq">*</span>
          </div>
          <div className={leftInactive ? "smPairCellDisabled" : ""}>
            <input
              list={`${listIdPrefix}-left`}
              value={left.installationName}
              onChange={(e) =>
                setLeft((p) => ({ ...p, installationName: e.target.value }))
              }
              placeholder={`${leftLabel}の設置場所名`}
              disabled={leftInactive}
            />
            <datalist id={`${listIdPrefix}-left`}>
              {installationOptions.map((v) => (
                <option key={`${listIdPrefix}-left-${v}`} value={v} />
              ))}
            </datalist>
          </div>
          <div className={rightInactive ? "smPairCellDisabled" : ""}>
            <input
              list={`${listIdPrefix}-right`}
              value={right.installationName}
              onChange={(e) =>
                setRight((p) => ({ ...p, installationName: e.target.value }))
              }
              placeholder={`${rightLabel}の設置場所名`}
              disabled={rightInactive}
            />
            <datalist id={`${listIdPrefix}-right`}>
              {installationOptions.map((v) => (
                <option key={`${listIdPrefix}-right-${v}`} value={v} />
              ))}
            </datalist>
          </div>
        </div>

        <div className="smPairTableRow">
          <div className="smPairLabel">
            電源相選択有効<span className="smReq">*</span>
          </div>
          <div>
            <select value={String(left.phaseEnabled)} onChange={(e) => setLeft((p) => ({ ...p, phaseEnabled: e.target.value === "true" }))}>
              <option value="true">有効</option>
              <option value="false">無効</option>
            </select>
          </div>
          <div>
            <select value={String(right.phaseEnabled)} onChange={(e) => setRight((p) => ({ ...p, phaseEnabled: e.target.value === "true" }))}>
              <option value="true">有効</option>
              <option value="false">無効</option>
            </select>
          </div>
        </div>

        <div className="smPairTableRow">
          <div className="smPairLabel">
            電源相<span className="smReq">*</span>
          </div>
          <div className={leftInactive ? "smPairCellDisabled" : ""}>
            <select value={left.powerPhase} onChange={(e) => setLeft((p) => ({ ...p, powerPhase: e.target.value as Phase }))} disabled={leftInactive}>
              {leftPhaseOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className={rightDisabled || rightInactive ? "smPairCellDisabled" : ""}>
            <select
              value={rightDisabled ? left.powerPhase : right.powerPhase}
              onChange={(e) => setRight((p) => ({ ...p, powerPhase: e.target.value as Phase }))}
              disabled={rightDisabled || rightInactive}
            >
              {rightPhaseOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="smPairTableRow">
          <div className="smPairLabel">
            力率（0-100）<span className="smReq">*</span>
          </div>
          <div className={leftInactive ? "smPairCellDisabled" : ""}>
            <input type="number" min={0} max={100} value={left.powerFactor} onChange={(e) => setLeft((p) => ({ ...p, powerFactor: clampPF(Number(e.target.value)) }))} disabled={leftInactive} />
          </div>
          <div className={rightInactive ? "smPairCellDisabled" : ""}>
            <input type="number" min={0} max={100} value={right.powerFactor} onChange={(e) => setRight((p) => ({ ...p, powerFactor: clampPF(Number(e.target.value)) }))} disabled={rightInactive} />
          </div>
        </div>

        <div className="smPairTableRow">
          <div className="smPairLabel">
            CT接続<span className="smReq">*</span>
          </div>
          <div className={leftInactive ? "smPairCellDisabled" : ""}>
            <select value={left.ct} onChange={(e) => setLeft((p) => ({ ...p, ct: e.target.value as CT }))} disabled={leftInactive}>
              {CT_OPTIONS.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </div>
          <div className={rightDisabled || rightInactive ? "smPairCellDisabled" : ""}>
            <select
              value={rightDisabled ? left.ct : right.ct}
              onChange={(e) => setRight((p) => ({ ...p, ct: e.target.value as CT }))}
              disabled={rightDisabled || rightInactive}
            >
              {(rightDisabled ? [left.ct] : CT_OPTIONS).map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error ? <div className="smError">{error}</div> : null}
      <div className="smHint">
        ・三相3線/単相3線：右側の「電源相/CT」は左側と同一（選択不可）<br />
        ・単相2線：右側の「電源相/CT」を選択可能
      </div>
    </div>
  );
}
