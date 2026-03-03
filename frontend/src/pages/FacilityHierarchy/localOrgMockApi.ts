import type { OrgEntityType, OrgMasterItem } from "../../lib/api";

export const ORG_CACHE_KEY = "orgMastersCache_v1";
export const ORG_CURRENT_STORAGE_KEY = "orgCurrentMasters_v1";
export const ORG_PLAN_STORAGE_KEY = "orgPlanMasters_v1";

export type OrgCurrentData = {
  facilities: OrgMasterItem[];
  floors: OrgMasterItem[];
  lines: OrgMasterItem[];
};

type CsvPreviewData = {
  previewToken: string;
  toCreate: OrgMasterItem[];
  toUpdate: OrgMasterItem[];
  unchanged: OrgMasterItem[];
  invalid: Array<{ rowNo: number; reason: string }>;
};

const CSV_HEADER = [
  "entityType",
  "facilityId",
  "facilityName",
  "floorId",
  "floorName",
  "lineId",
  "lineName",
  "effectiveStart",
  "effectiveEnd",
  "isActive",
  "sortOrder",
  "remark",
];

function nowIso(): string {
  return new Date().toISOString().replace(".000Z", "Z");
}

function ensureIso(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error("invalid effectiveStart/effectiveEnd");
  return d.toISOString().replace(".000Z", "Z");
}

function keyOf(item: Pick<OrgMasterItem, "entityType" | "facilityId" | "floorId" | "lineId" | "effectiveStart">): string {
  if (item.entityType === "FACILITY") return `FACILITY|${item.facilityId}|${item.effectiveStart}`;
  if (item.entityType === "FLOOR") return `FLOOR|${item.facilityId}|${item.floorId || ""}|${item.effectiveStart}`;
  return `LINE|${item.facilityId}|${item.floorId || ""}|${item.lineId || ""}|${item.effectiveStart}`;
}

function compareBySortOrder(a: OrgMasterItem, b: OrgMasterItem): number {
  const as = Number(a.sortOrder || 0);
  const bs = Number(b.sortOrder || 0);
  if (as !== bs) return as - bs;
  return String(a.entityKey || "").localeCompare(String(b.entityKey || ""));
}

function seedData(): OrgCurrentData {
  const start = "2026-01-01T00:00:00Z";
  const end = "2026-04-30T23:59:59Z";
  const updatedAt = nowIso();
  const facilities: OrgMasterItem[] = [
    {
      entityType: "FACILITY",
      facilityId: "matsuo_1",
      facilityName: "松尾工場",
      effectiveStart: start,
      effectiveEnd: end,
      isActive: true,
      sortOrder: 1,
      remark: "seed",
      updatedAt,
      entityKey: "FACILITY#matsuo_1#2026-01-01T00:00:00Z",
    },
    {
      entityType: "FACILITY",
      facilityId: "kashima_1",
      facilityName: "鹿島工場",
      effectiveStart: start,
      effectiveEnd: end,
      isActive: true,
      sortOrder: 2,
      remark: "seed",
      updatedAt,
      entityKey: "FACILITY#kashima_1#2026-01-01T00:00:00Z",
    },
  ];
  const floors: OrgMasterItem[] = [
    {
      entityType: "FLOOR",
      facilityId: "matsuo_1",
      floorId: "1F",
      floorName: "1F",
      effectiveStart: start,
      effectiveEnd: end,
      isActive: true,
      sortOrder: 1,
      remark: "",
      updatedAt,
      entityKey: "FLOOR#matsuo_1#1F#2026-01-01T00:00:00Z",
    },
    {
      entityType: "FLOOR",
      facilityId: "matsuo_1",
      floorId: "2F",
      floorName: "2F",
      effectiveStart: start,
      effectiveEnd: end,
      isActive: true,
      sortOrder: 2,
      remark: "",
      updatedAt,
      entityKey: "FLOOR#matsuo_1#2F#2026-01-01T00:00:00Z",
    },
  ];
  const lines: OrgMasterItem[] = [
    {
      entityType: "LINE",
      facilityId: "matsuo_1",
      floorId: "1F",
      lineId: "line01",
      lineName: "ライン01",
      effectiveStart: start,
      effectiveEnd: end,
      isActive: true,
      sortOrder: 1,
      remark: "",
      updatedAt,
      entityKey: "LINE#matsuo_1#1F#line01#2026-01-01T00:00:00Z",
    },
    {
      entityType: "LINE",
      facilityId: "matsuo_1",
      floorId: "1F",
      lineId: "line02",
      lineName: "ライン02",
      effectiveStart: start,
      effectiveEnd: end,
      isActive: true,
      sortOrder: 2,
      remark: "",
      updatedAt,
      entityKey: "LINE#matsuo_1#1F#line02#2026-01-01T00:00:00Z",
    },
  ];
  return { facilities, floors, lines };
}

function readCacheData(): OrgCurrentData | null {
  try {
    const raw = sessionStorage.getItem(ORG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: OrgCurrentData };
    const d = parsed?.data;
    if (!d || !Array.isArray(d.facilities) || !Array.isArray(d.floors) || !Array.isArray(d.lines)) return null;
    return d;
  } catch {
    return null;
  }
}

function readCurrentStore(): OrgCurrentData {
  try {
    const raw = localStorage.getItem(ORG_CURRENT_STORAGE_KEY);
    if (!raw) throw new Error("empty");
    const parsed = JSON.parse(raw) as OrgCurrentData;
    if (!Array.isArray(parsed.facilities) || !Array.isArray(parsed.floors) || !Array.isArray(parsed.lines)) {
      throw new Error("invalid");
    }
    return parsed;
  } catch {
    const fromCache = readCacheData();
    const init = fromCache || seedData();
    writeCurrentStore(init);
    return init;
  }
}

function writeCurrentStore(data: OrgCurrentData): void {
  const normalized: OrgCurrentData = {
    facilities: [...data.facilities].sort(compareBySortOrder),
    floors: [...data.floors].sort(compareBySortOrder),
    lines: [...data.lines].sort(compareBySortOrder),
  };
  localStorage.setItem(ORG_CURRENT_STORAGE_KEY, JSON.stringify(normalized));
  sessionStorage.setItem(
    ORG_CACHE_KEY,
    JSON.stringify({
      fetchedAt: Date.now(),
      data: normalized,
    }),
  );
}

export function getCurrentSnapshot(): OrgCurrentData {
  return readCurrentStore();
}

export function overwriteCurrentSnapshot(data: OrgCurrentData): void {
  writeCurrentStore(data);
}

export async function listOrgMastersLocal(asOf?: string, includeInactive = true): Promise<{ data: OrgCurrentData }> {
  const d = readCurrentStore();
  const now = new Date(asOf || nowIso());
  const filter = (x: OrgMasterItem) => {
    const s = new Date(x.effectiveStart);
    const e = new Date(x.effectiveEnd);
    const activePeriod = !Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && s <= now && now < e;
    if (!activePeriod) return false;
    if (!includeInactive && x.isActive === false) return false;
    return true;
  };
  return {
    data: {
      facilities: d.facilities.filter(filter),
      floors: d.floors.filter(filter),
      lines: d.lines.filter(filter),
    },
  };
}

function ensureCreateInput(item: OrgMasterItem): void {
  if (!item.entityType || !item.facilityId) throw new Error("entityType/facilityId is required");
  if (!item.effectiveStart || !item.effectiveEnd) throw new Error("effectiveStart/effectiveEnd is required");
  ensureIso(item.effectiveStart);
  ensureIso(item.effectiveEnd);
  if (new Date(item.effectiveStart) >= new Date(item.effectiveEnd)) throw new Error("effectiveStart must be before effectiveEnd");
  if (item.entityType === "FACILITY" && !item.facilityName) throw new Error("facilityName is required");
  if (item.entityType === "FLOOR" && (!item.floorId || !item.floorName)) throw new Error("floorId/floorName is required");
  if (item.entityType === "LINE" && (!item.floorId || !item.lineId || !item.lineName)) throw new Error("floorId/lineId/lineName is required");
}

export async function createOrgMasterLocal(item: OrgMasterItem): Promise<void> {
  ensureCreateInput(item);
  const d = readCurrentStore();
  const updatedAt = nowIso();
  const n: OrgMasterItem = {
    ...item,
    isActive: item.isActive !== false,
    sortOrder: Number(item.sortOrder || 0),
    remark: String(item.remark || ""),
    updatedAt,
    entityKey: item.entityKey || keyOf(item),
  };
  const arr = n.entityType === "FACILITY" ? d.facilities : n.entityType === "FLOOR" ? d.floors : d.lines;
  const k = keyOf(n);
  if (arr.some((x) => keyOf(x) === k)) throw new Error("同一キーのデータが存在します");
  arr.push(n);
  writeCurrentStore(d);
}

export async function updateOrgMasterLocal(item: OrgMasterItem): Promise<void> {
  ensureCreateInput(item);
  const d = readCurrentStore();
  const arr = item.entityType === "FACILITY" ? d.facilities : item.entityType === "FLOOR" ? d.floors : d.lines;
  const k = keyOf(item);
  const idx = arr.findIndex((x) => keyOf(x) === k);
  if (idx < 0) throw new Error("対象データが見つかりません");
  arr[idx] = {
    ...arr[idx],
    ...item,
    isActive: item.isActive !== false,
    sortOrder: Number(item.sortOrder || 0),
    remark: String(item.remark || ""),
    updatedAt: nowIso(),
    entityKey: arr[idx].entityKey || keyOf(item),
  };
  writeCurrentStore(d);
}

export async function deleteOrgMastersLocal(targets: Array<{ entityType: OrgEntityType; facilityId: string; floorId?: string; lineId?: string; effectiveStart: string }>): Promise<void> {
  const d = readCurrentStore();
  const targetSet = new Set(targets.map((x) => keyOf(x as any)));
  d.facilities = d.facilities.filter((x) => !targetSet.has(keyOf(x)));
  d.floors = d.floors.filter((x) => !targetSet.has(keyOf(x)));
  d.lines = d.lines.filter((x) => !targetSet.has(keyOf(x)));
  writeCurrentStore(d);
}

export async function previewCsvLocal(csvText: string): Promise<CsvPreviewData> {
  const lines = csvText.split(/\r?\n/).filter((x) => x.length > 0);
  if (lines.length < 2) throw new Error("CSVが空です");
  const header = lines[0].split(",");
  if (header.join(",") !== CSV_HEADER.join(",")) {
    throw new Error(`CSVヘッダーは ${CSV_HEADER.join(",")} である必要があります`);
  }
  const d = readCurrentStore();
  const currentMap = new Map<string, OrgMasterItem>();
  for (const x of [...d.facilities, ...d.floors, ...d.lines]) currentMap.set(keyOf(x), x);

  const toCreate: OrgMasterItem[] = [];
  const toUpdate: OrgMasterItem[] = [];
  const unchanged: OrgMasterItem[] = [];
  const invalid: Array<{ rowNo: number; reason: string }> = [];
  const upserts: OrgMasterItem[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const c = lines[i].split(",");
    try {
      const item: OrgMasterItem = {
        entityType: String(c[0] || "").trim().toUpperCase() as OrgEntityType,
        facilityId: String(c[1] || "").trim(),
        facilityName: String(c[2] || "").trim(),
        floorId: String(c[3] || "").trim(),
        floorName: String(c[4] || "").trim(),
        lineId: String(c[5] || "").trim(),
        lineName: String(c[6] || "").trim(),
        effectiveStart: String(c[7] || "").trim(),
        effectiveEnd: String(c[8] || "").trim(),
        isActive: String(c[9] || "true").trim().toLowerCase() !== "false",
        sortOrder: Number(c[10] || 0),
        remark: String(c[11] || "").trim(),
      };
      ensureCreateInput(item);
      const k = keyOf(item);
      const old = currentMap.get(k);
      if (!old) toCreate.push(item);
      else {
        const same = JSON.stringify({ ...old, updatedAt: undefined, entityKey: undefined }) === JSON.stringify({ ...item, updatedAt: undefined, entityKey: undefined });
        if (same) unchanged.push(item);
        else toUpdate.push(item);
      }
      upserts.push(item);
    } catch (e: any) {
      invalid.push({ rowNo: i + 1, reason: e?.message || "invalid row" });
    }
  }

  const previewToken = btoa(unescape(encodeURIComponent(JSON.stringify({ upserts, at: Date.now() }))));
  return { previewToken, toCreate, toUpdate, unchanged, invalid };
}

export async function applyCsvPreviewLocal(previewToken: string): Promise<void> {
  const decoded = JSON.parse(decodeURIComponent(escape(atob(previewToken)))) as { upserts: OrgMasterItem[] };
  const upserts = decoded?.upserts || [];
  const d = readCurrentStore();
  const replace = (arr: OrgMasterItem[], item: OrgMasterItem): OrgMasterItem[] => {
    const k = keyOf(item);
    const idx = arr.findIndex((x) => keyOf(x) === k);
    const updated = { ...item, updatedAt: nowIso(), entityKey: item.entityKey || keyOf(item) };
    if (idx < 0) return [...arr, updated];
    const next = [...arr];
    next[idx] = { ...next[idx], ...updated };
    return next;
  };
  for (const item of upserts) {
    if (item.entityType === "FACILITY") d.facilities = replace(d.facilities, item);
    else if (item.entityType === "FLOOR") d.floors = replace(d.floors, item);
    else d.lines = replace(d.lines, item);
  }
  writeCurrentStore(d);
}

export async function extendFacilityEndLocal(facilityId: string, nextEndIso: string): Promise<void> {
  const d = readCurrentStore();
  const newEnd = ensureIso(nextEndIso);
  const apply = (x: OrgMasterItem) =>
    x.facilityId === facilityId ? { ...x, effectiveEnd: newEnd, updatedAt: nowIso() } : x;
  d.facilities = d.facilities.map(apply);
  d.floors = d.floors.map(apply);
  d.lines = d.lines.map(apply);
  writeCurrentStore(d);
}
