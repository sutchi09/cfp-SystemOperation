export type Circuit = "A" | "B" | "C" | "D";

export type SensorMaster = {
  sensorId: string;
  equipmentId: string;
  equipmentName: string;
  lineId: string;
  lineName: string;
  cycleLabel: string;
  active: boolean;
};

export type FacilityMaster = {
  facilityId: string;
  facilityName: string;
  lines: Array<{ lineId: string; lineName: string }>;
  sensors: SensorMaster[];
};

export type DirectiveTarget = {
  sensorId: string;
  equipmentId: string;
  lineId: string;
  circuit: Circuit;
  startAt: string;
  endAt: string;
};

export type DeviceFetchLog = {
  deviceId: string;
  fetchedAt: string;
  status: "FETCHED" | "ACKED";
};

export type CompletionLog = {
  sensorId: string;
  circuit: Circuit;
  completedAt: string;
  status: "DONE" | "FAILED";
  message?: string;
};

export type DirectiveRequest = {
  requestId: string;
  facilityId: string;
  facilityName: string;
  lineId: string | "all";
  lineName: string;
  registeredAt: string;
  registeredBy: string;
  payloadVersion: number;
  payloadS3Key: string;
  targets: DirectiveTarget[];
  status: "REGISTERED" | "IN_PROGRESS" | "DONE" | "PARTIAL" | "CANCELLED";
  fetchLogs: DeviceFetchLog[];
  completionLogs: CompletionLog[];
};

export const FACILITY_DATA: Record<string, FacilityMaster> = {
  matsuo_1: {
    facilityId: "matsuo_1",
    facilityName: "松尾工場",
    lines: [
      { lineId: "line01", lineName: "ライン01" },
      { lineId: "line02", lineName: "ライン02" },
    ],
    sensors: [
      { sensorId: "250900108", equipmentId: "eq-mt-001", equipmentName: "プレス機B", lineId: "line01", lineName: "ライン01", cycleLabel: "1時間", active: true },
      { sensorId: "251100007", equipmentId: "eq-mt-002", equipmentName: "縦型成型機A", lineId: "line01", lineName: "ライン01", cycleLabel: "1時間", active: true },
      { sensorId: "251100015", equipmentId: "eq-mt-003", equipmentName: "塗装ブース1", lineId: "line02", lineName: "ライン02", cycleLabel: "1時間", active: true },
      { sensorId: "251100018", equipmentId: "eq-mt-004", equipmentName: "搬送コンベア2", lineId: "line02", lineName: "ライン02", cycleLabel: "1時間", active: false },
    ],
  },
  "test-dev": {
    facilityId: "test-dev",
    facilityName: "NESテスト工場",
    lines: [
      { lineId: "line-a", lineName: "テストラインA" },
      { lineId: "line-b", lineName: "テストラインB" },
    ],
    sensors: [
      { sensorId: "251100012", equipmentId: "eq-td-001", equipmentName: "試験炉1号", lineId: "line-a", lineName: "テストラインA", cycleLabel: "1時間", active: true },
      { sensorId: "251100016", equipmentId: "eq-td-002", equipmentName: "試験炉2号", lineId: "line-b", lineName: "テストラインB", cycleLabel: "1時間", active: true },
      { sensorId: "251100021", equipmentId: "eq-td-003", equipmentName: "振動試験機A", lineId: "line-a", lineName: "テストラインA", cycleLabel: "1時間", active: true },
      { sensorId: "251100027", equipmentId: "eq-td-004", equipmentName: "恒温槽B", lineId: "line-b", lineName: "テストラインB", cycleLabel: "1時間", active: true },
    ],
  },
};

const STORAGE_KEY = "collectionDirectiveRequests_v1";

function load(): DirectiveRequest[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DirectiveRequest[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function save(items: DirectiveRequest[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

export function listDirectiveRequests(): DirectiveRequest[] {
  return load().sort((a, b) => (a.registeredAt < b.registeredAt ? 1 : -1));
}

export function getDirectiveRequest(requestId: string): DirectiveRequest | null {
  const list = load();
  return list.find((x) => x.requestId === requestId) ?? null;
}

export function addDirectiveRequest(req: DirectiveRequest): void {
  const list = load();
  list.push(req);
  save(list);
}

export function updateDirectiveRequest(requestId: string, updater: (old: DirectiveRequest) => DirectiveRequest): void {
  const next = load().map((x) => (x.requestId === requestId ? updater(x) : x));
  save(next);
}

export function formatJst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

export function makeRequestId(): string {
  const d = new Date();
  const ts = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`;
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `REQ-${ts}-${rand}`;
}

export function statusFromLogs(req: DirectiveRequest): DirectiveRequest["status"] {
  if (req.status === "CANCELLED") return "CANCELLED";
  const total = req.targets.length;
  const done = req.completionLogs.filter((x) => x.status === "DONE").length;
  const failed = req.completionLogs.filter((x) => x.status === "FAILED").length;
  if (total === 0) return "REGISTERED";
  if (done === total) return "DONE";
  if (done + failed === total && failed > 0) return "PARTIAL";
  if (done > 0 || failed > 0 || req.fetchLogs.length > 0) return "IN_PROGRESS";
  return "REGISTERED";
}
