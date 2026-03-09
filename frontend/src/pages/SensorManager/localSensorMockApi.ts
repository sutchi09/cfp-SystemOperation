import { ORG_PLAN_STORAGE_KEY, getCurrentSnapshot } from "../FacilityHierarchy/localOrgMockApi";

export type SensorChannel = "A" | "B" | "C" | "D";
export type SensorSetting = {
  id: string;
  facilityId: string;
  floorId?: string;
  lineId?: string;
  sensorId: string;
  sensorModel: string;
  measurementMode?: "SIMPLE" | "DETAIL";
  frequency?: "50Hz" | "60Hz";
  channel: SensorChannel;
  installName: string;
  powerTarget?: "THREE_PHASE_3WIRE" | "SINGLE_PHASE_3WIRE" | "SINGLE_PHASE_2WIRE";
  phaseEnabled?: boolean;
  powerPhase?: "RS_200V" | "RS_100V" | "RN_100V" | "LN_200V" | "LN_100V";
  powerFactor?: number;
  ctConnection?: "NONE" | "50A" | "100A" | "200A" | "400A" | "600A";
  isActive: boolean;
  remark: string;
  updatedAt: string;
};

export type SensorPlanSetting = SensorSetting & {
  planId: string;
};

const SENSOR_CURRENT_KEY = "sensorCurrentSettings_v1";
const SENSOR_PLAN_KEY = "sensorPlanSettings_v1";

function nowIso(): string {
  return new Date().toISOString().replace(".000Z", "Z");
}

function seedCurrent(): SensorSetting[] {
  return [
    {
      id: "matsuo_1-250900108-A",
      facilityId: "matsuo_1",
      floorId: "1F",
      lineId: "line01",
      sensorId: "250900108",
      sensorModel: "EM-B01T",
      measurementMode: "DETAIL",
      frequency: "50Hz",
      channel: "A",
      installName: "射出機A",
      powerTarget: "THREE_PHASE_3WIRE",
      phaseEnabled: true,
      powerPhase: "RS_200V",
      powerFactor: 100,
      ctConnection: "600A",
      isActive: true,
      remark: "",
      updatedAt: nowIso(),
    },
    {
      id: "matsuo_1-250900108-B",
      facilityId: "matsuo_1",
      floorId: "1F",
      lineId: "line01",
      sensorId: "250900108",
      sensorModel: "EM-B01T",
      measurementMode: "DETAIL",
      frequency: "50Hz",
      channel: "B",
      installName: "射出機A",
      powerTarget: "THREE_PHASE_3WIRE",
      phaseEnabled: true,
      powerPhase: "RS_200V",
      powerFactor: 100,
      ctConnection: "600A",
      isActive: true,
      remark: "",
      updatedAt: nowIso(),
    },
  ];
}

function ensurePlanSeedsIfMissing(): void {
  try {
    const raw = localStorage.getItem(ORG_PLAN_STORAGE_KEY);
    const loaded = raw ? (JSON.parse(raw) as Array<any>) : [];
    const plans = Array.isArray(loaded) ? loaded : [];
    const now = nowIso();
    const facilities = listFacilitiesFromCurrentMaster();
    const out = [...plans];

    for (const f of facilities) {
      const exists = out.filter((x) => String(x.facilityId || "") === f.facilityId);
      if (exists.length >= 2) continue;
      if (!exists.some((x) => String(x.planId || "").includes("SEED-202605"))) {
        out.push({
          planId: `PLAN-SEED-202605-${f.facilityId}`,
          facilityId: f.facilityId,
          planName: `計画1(${f.facilityId})`,
          effectiveStart: "2026-05-01T00:00:00Z",
          effectiveEnd: "2026-10-31T23:59:59Z",
          updatedAt: now,
          rows: [],
        });
      }
      if (!exists.some((x) => String(x.planId || "").includes("SEED-202611"))) {
        out.push({
          planId: `PLAN-SEED-202611-${f.facilityId}`,
          facilityId: f.facilityId,
          planName: `計画2(${f.facilityId})`,
          effectiveStart: "2026-11-01T00:00:00Z",
          effectiveEnd: "2027-03-15T23:59:59Z",
          updatedAt: now,
          rows: [],
        });
      }
    }

    localStorage.setItem(ORG_PLAN_STORAGE_KEY, JSON.stringify(out));
  } catch {
    // no-op
  }
}

function seedPlanSensorSettings(): SensorPlanSetting[] {
  ensurePlanSeedsIfMissing();
  const plans = (() => {
    try {
      const raw = localStorage.getItem(ORG_PLAN_STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as Array<any>) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();
  const current = listCurrentSensorSettings();
  const rows: SensorPlanSetting[] = [];
  for (const p of plans) {
    const pid = String(p.planId || "");
    const fid = String(p.facilityId || "");
    if (!pid || !fid) continue;
    const src = current.filter((x) => x.facilityId === fid);
    for (const s of src) {
      rows.push({
        ...s,
        id: `${pid}-${s.facilityId}-${s.floorId || "-"}-${s.lineId || "-"}-${s.sensorId}-${s.channel}`,
        planId: pid,
        updatedAt: nowIso(),
      });
    }
  }
  return rows;
}

export function listFacilitiesFromCurrentMaster(): Array<{ facilityId: string; facilityName: string }> {
  const snapshot = getCurrentSnapshot();
  return snapshot.facilities.map((x) => ({
    facilityId: String(x.facilityId || ""),
    facilityName: String(x.facilityName || x.facilityId || ""),
  }));
}

export function listFloorsByFacility(facilityId: string): Array<{ floorId: string; floorName: string }> {
  const snapshot = getCurrentSnapshot();
  const map = new Map<string, string>();
  for (const f of snapshot.floors) {
    if (String(f.facilityId || "") !== facilityId) continue;
    map.set(String(f.floorId || ""), String(f.floorName || f.floorId || ""));
  }
  return Array.from(map.entries()).map(([floorId, floorName]) => ({ floorId, floorName }));
}

export function listLinesByFacilityFloor(
  facilityId: string,
  floorId: string,
): Array<{ lineId: string; lineName: string }> {
  const snapshot = getCurrentSnapshot();
  const map = new Map<string, string>();
  for (const l of snapshot.lines) {
    if (String(l.facilityId || "") !== facilityId) continue;
    if (String(l.floorId || "") !== floorId) continue;
    map.set(String(l.lineId || ""), String(l.lineName || l.lineId || ""));
  }
  return Array.from(map.entries()).map(([lineId, lineName]) => ({ lineId, lineName }));
}

export function listPlansByFacility(facilityId: string): Array<{ planId: string; planName: string; effectiveStart: string; effectiveEnd: string }> {
  ensurePlanSeedsIfMissing();
  try {
    const raw = localStorage.getItem(ORG_PLAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<any>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x.facilityId === facilityId)
      .map((x) => ({
        planId: String(x.planId || ""),
        planName: String(x.planName || x.planId || ""),
        effectiveStart: String(x.effectiveStart || ""),
        effectiveEnd: String(x.effectiveEnd || ""),
      }));
  } catch {
    return [];
  }
}

export function listCurrentSensorSettings(): SensorSetting[] {
  try {
    const raw = localStorage.getItem(SENSOR_CURRENT_KEY);
    if (!raw) throw new Error("empty");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("invalid");
    return parsed as SensorSetting[];
  } catch {
    const seeded = seedCurrent();
    localStorage.setItem(SENSOR_CURRENT_KEY, JSON.stringify(seeded));
    return seeded;
  }
}

export function saveCurrentSensorSettings(rows: SensorSetting[]): void {
  localStorage.setItem(SENSOR_CURRENT_KEY, JSON.stringify(rows));
}

export function upsertCurrentSensorSetting(row: Omit<SensorSetting, "id" | "updatedAt">): void {
  const rows = listCurrentSensorSettings();
  const id = `${row.facilityId}-${row.floorId || "-"}-${row.lineId || "-"}-${row.sensorId}-${row.channel}`;
  const next: SensorSetting = { ...row, id, updatedAt: nowIso() };
  const idx = rows.findIndex((x) => x.id === id);
  if (idx < 0) rows.push(next);
  else rows[idx] = next;
  saveCurrentSensorSettings(rows);
}

export function deleteCurrentSensorSettings(ids: string[]): void {
  const rows = listCurrentSensorSettings().filter((x) => !ids.includes(x.id));
  saveCurrentSensorSettings(rows);
}

export function listPlanSensorSettings(): SensorPlanSetting[] {
  try {
    const raw = localStorage.getItem(SENSOR_PLAN_KEY);
    if (!raw) {
      const seeded = seedPlanSensorSettings();
      localStorage.setItem(SENSOR_PLAN_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      const seeded = seedPlanSensorSettings();
      localStorage.setItem(SENSOR_PLAN_KEY, JSON.stringify(seeded));
      return seeded;
    }
    if (parsed.length === 0) {
      const seeded = seedPlanSensorSettings();
      localStorage.setItem(SENSOR_PLAN_KEY, JSON.stringify(seeded));
      return seeded;
    }
    return parsed as SensorPlanSetting[];
  } catch {
    const seeded = seedPlanSensorSettings();
    localStorage.setItem(SENSOR_PLAN_KEY, JSON.stringify(seeded));
    return seeded;
  }
}

export function savePlanSensorSettings(rows: SensorPlanSetting[]): void {
  localStorage.setItem(SENSOR_PLAN_KEY, JSON.stringify(rows));
}

export function upsertPlanSensorSetting(row: Omit<SensorPlanSetting, "id" | "updatedAt">): void {
  const rows = listPlanSensorSettings();
  const id = `${row.planId}-${row.facilityId}-${row.floorId || "-"}-${row.lineId || "-"}-${row.sensorId}-${row.channel}`;
  const next: SensorPlanSetting = { ...row, id, updatedAt: nowIso() };
  const idx = rows.findIndex((x) => x.id === id);
  if (idx < 0) rows.push(next);
  else rows[idx] = next;
  savePlanSensorSettings(rows);
}

export function deletePlanSensorSettings(ids: string[]): void {
  const rows = listPlanSensorSettings().filter((x) => !ids.includes(x.id));
  savePlanSensorSettings(rows);
}
