import { useEffect, useMemo, useState } from "react";
import Modal from "../../components/ui/Modal";
import {
  applyCsvPreviewLocal,
  createOrgMasterLocal,
  deleteOrgMastersLocal,
  extendFacilityEndLocal,
  listOrgMastersLocal,
  previewCsvLocal,
  ORG_PLAN_STORAGE_KEY,
  updateOrgMasterLocal,
} from "./localOrgMockApi";
import { listOrgMasters, listSensorMasters, type OrgMasterItem } from "../../lib/api";
import "./facility-hierarchy.css";

type RunStatus = "active" | "stopped";
type Facility = {
  facilityId: string;
  facilityName: string;
  remark: string;
  updatedAt: string;
  status: RunStatus;
  effectiveStart: string;
  effectiveEnd: string;
};
type Floor = {
  facilityId: string;
  floorId: string;
  floorName: string;
  remark: string;
  updatedAt: string;
  status: RunStatus;
  effectiveStart: string;
  effectiveEnd: string;
};
type Line = {
  facilityId: string;
  floorId: string;
  lineId: string;
  lineName: string;
  remark: string;
  updatedAt: string;
  status: RunStatus;
  effectiveStart: string;
  effectiveEnd: string;
};
type Equipment = {
  facilityId: string;
  floorId: string;
  lineId: string;
  equipmentId: string;
  equipmentName: string;
  remark: string;
  updatedAt: string;
  status: RunStatus;
};

type SelectedNode =
  | { type: "facility"; facilityId: string }
  | { type: "floor"; facilityId: string; floorId: string }
  | { type: "line"; facilityId: string; floorId: string; lineId: string }
  | { type: "equipment"; facilityId: string; floorId: string; lineId: string; equipmentId: string };

type EntityLevel = "facility" | "floor" | "line" | "equipment";
type FormMode = "add" | "edit";

type FormDialog = {
  open: boolean;
  mode: FormMode;
  level: EntityLevel;
  parentFacilityId: string;
  parentFloorId: string;
  parentLineId: string;
  id: string;
  name: string;
  remark: string;
  status: RunStatus;
  error: string;
};

type CsvDialog = {
  open: boolean;
  csvText: string;
  error: string;
};

const floorKey = (facilityId: string, floorId: string) => `${facilityId}::${floorId}`;
const lineKey = (facilityId: string, floorId: string, lineId: string) => `${facilityId}::${floorId}::${lineId}`;
const ORG_CACHE_KEY = "orgMastersCache_v1";
const ORG_EQUIPMENT_STORAGE_KEY = "orgEquipmentCurrent_v1";

function normalizeCode(value: string): string {
  return value.trim().replace(/\s+/g, "_");
}

function isoNowDayStart(): string {
  const d = new Date();
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0));
  return utc.toISOString().replace(".000Z", "Z");
}

function isoFarFuture(): string {
  return "2099-12-31T23:59:59Z";
}

function statusFromActive(v: boolean | undefined): RunStatus {
  return v === false ? "stopped" : "active";
}

function activeFromStatus(s: RunStatus): boolean {
  return s === "active";
}

function textFromIso(iso?: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  } catch {
    return iso;
  }
}

function toFacility(x: OrgMasterItem): Facility {
  return {
    facilityId: String(x.facilityId || ""),
    facilityName: String(x.facilityName || x.facilityId || ""),
    remark: String(x.remark || ""),
    updatedAt: textFromIso(x.updatedAt),
    status: statusFromActive(x.isActive),
    effectiveStart: String(x.effectiveStart || ""),
    effectiveEnd: String(x.effectiveEnd || ""),
  };
}

function toFloor(x: OrgMasterItem): Floor {
  return {
    facilityId: String(x.facilityId || ""),
    floorId: String(x.floorId || ""),
    floorName: String(x.floorName || x.floorId || ""),
    remark: String(x.remark || ""),
    updatedAt: textFromIso(x.updatedAt),
    status: statusFromActive(x.isActive),
    effectiveStart: String(x.effectiveStart || ""),
    effectiveEnd: String(x.effectiveEnd || ""),
  };
}

function toLine(x: OrgMasterItem): Line {
  return {
    facilityId: String(x.facilityId || ""),
    floorId: String(x.floorId || ""),
    lineId: String(x.lineId || ""),
    lineName: String(x.lineName || x.lineId || ""),
    remark: String(x.remark || ""),
    updatedAt: textFromIso(x.updatedAt),
    status: statusFromActive(x.isActive),
    effectiveStart: String(x.effectiveStart || ""),
    effectiveEnd: String(x.effectiveEnd || ""),
  };
}

type OrgCachePayload = {
  fetchedAt: number;
  data: {
    facilities: OrgMasterItem[];
    floors: OrgMasterItem[];
    lines: OrgMasterItem[];
  };
};

function writeOrgCache(facilities: OrgMasterItem[], floors: OrgMasterItem[], lines: OrgMasterItem[]) {
  try {
    const payload: OrgCachePayload = {
      fetchedAt: Date.now(),
      data: { facilities, floors, lines },
    };
    sessionStorage.setItem(ORG_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore cache write errors
  }
}

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("file_read_error"));
    reader.readAsText(file, "utf-8");
  });
}

function toUtcIsoFromLocalInput(v: string): string {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().replace(".000Z", "Z");
}

function readEquipmentsStore(): Equipment[] {
  try {
    const raw = localStorage.getItem(ORG_EQUIPMENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Equipment[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeEquipmentsStore(items: Equipment[]): void {
  localStorage.setItem(ORG_EQUIPMENT_STORAGE_KEY, JSON.stringify(items));
}

function downloadText(fileName: string, text: string) {
  const blob = new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function csvEscape(v: string): string {
  const s = String(v ?? "");
  if (!/[",\n]/.test(s)) return s;
  return `"${s.replace(/"/g, "\"\"")}"`;
}

export default function FacilityHierarchyPage() {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [equipments, setEquipments] = useState<Equipment[]>([]);

  const [selected, setSelected] = useState<SelectedNode>({
    type: "facility",
    facilityId: "",
  });
  const [checkedKeys, setCheckedKeys] = useState<string[]>([]);
  const [expandedFacilities, setExpandedFacilities] = useState<string[]>([]);
  const [expandedFloors, setExpandedFloors] = useState<string[]>([]);

  const [formDialog, setFormDialog] = useState<FormDialog>({
    open: false,
    mode: "add",
    level: "facility",
    parentFacilityId: "",
    parentFloorId: "",
    parentLineId: "",
    id: "",
    name: "",
    remark: "",
    status: "active",
    error: "",
  });
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [scopeAll, setScopeAll] = useState(true);
  const [csvDialog, setCsvDialog] = useState<CsvDialog>({
    open: false,
    csvText: "",
    error: "",
  });
  const [treeFilter, setTreeFilter] = useState("");
  const [tableQuery, setTableQuery] = useState("");
  const [tableKind, setTableKind] = useState<"all" | EntityLevel>("all");
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState("");
  const [extendDialogOpen, setExtendDialogOpen] = useState(false);
  const [extendEndAtLocal, setExtendEndAtLocal] = useState("");

  const mergeEquipments = (apiItems: Equipment[], localItems: Equipment[]): Equipment[] => {
    const map = new Map<string, Equipment>();
    for (const e of apiItems) map.set(`${e.facilityId}|${e.floorId}|${e.lineId}|${e.equipmentId}`, e);
    for (const e of localItems) map.set(`${e.facilityId}|${e.floorId}|${e.lineId}|${e.equipmentId}`, e);
    return Array.from(map.values());
  };

  const applyOrgPayload = (
    facItems: OrgMasterItem[],
    floorItems: OrgMasterItem[],
    lineItems: OrgMasterItem[],
    equipmentItems: Equipment[],
  ) => {
    const nextFacilities = facItems.map(toFacility);
    const nextFloors = floorItems.map(toFloor);
    const nextLines = lineItems.map(toLine);
    const mergedEquipments = mergeEquipments(equipmentItems, readEquipmentsStore());
    setFacilities(nextFacilities);
    setFloors(nextFloors);
    setLines(nextLines);
    setEquipments(mergedEquipments);
    writeEquipmentsStore(mergedEquipments);
    setExpandedFacilities(nextFacilities.map((x) => x.facilityId));
    setExpandedFloors(nextFloors.map((x) => floorKey(x.facilityId, x.floorId)));
    if (nextFacilities.length > 0) {
      setSelected((prev) =>
        prev.facilityId ? prev : { type: "facility", facilityId: nextFacilities[0].facilityId },
      );
    }
  };

  const reloadFromApi = async () => {
    setLoading(true);
    setApiError("");
    try {
      const [orgRes, sensorMasterRes] = await Promise.all([
        listOrgMasters({ asOf: new Date().toISOString(), includeInactive: true }),
        listSensorMasters(),
      ]);
      const orgData = orgRes.data || {};
      const facItems = (orgData.facilities || []) as OrgMasterItem[];
      const floorItems = (orgData.floors || []) as OrgMasterItem[];
      const lineItems = (orgData.lines || []) as OrgMasterItem[];
      const rawEquipments = (sensorMasterRes?.data?.equipments || []) as Array<{
        facilityId?: string;
        areaId?: string;
        lineId?: string;
        equipmentId?: string;
        equipmentName?: string;
      }>;
      const equipmentItems: Equipment[] = rawEquipments
        .filter((x) => x.facilityId && x.areaId && x.lineId && x.equipmentId)
        .map((x) => ({
          facilityId: String(x.facilityId),
          floorId: String(x.areaId),
          lineId: String(x.lineId),
          equipmentId: String(x.equipmentId),
          equipmentName: String(x.equipmentName || x.equipmentId || ""),
          remark: "",
          updatedAt: "",
          status: "active",
        }));
      applyOrgPayload(facItems, floorItems, lineItems, equipmentItems);
      writeOrgCache(facItems, floorItems, lineItems);
    } catch (e: any) {
      try {
        const res = await listOrgMastersLocal(new Date().toISOString(), true);
        const data = res.data || {};
        const facItems = (data.facilities || []) as OrgMasterItem[];
        const floorItems = (data.floors || []) as OrgMasterItem[];
        const lineItems = (data.lines || []) as OrgMasterItem[];
        applyOrgPayload(facItems, floorItems, lineItems, readEquipmentsStore());
      } catch {
        setApiError(e?.message || "マスタ取得に失敗しました。");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reloadFromApi();
  }, []);

  const floorsByFacility = useMemo(() => {
    const map = new Map<string, Floor[]>();
    for (const floor of floors) {
      if (!map.has(floor.facilityId)) map.set(floor.facilityId, []);
      map.get(floor.facilityId)!.push(floor);
    }
    return map;
  }, [floors]);

  const linesByFloor = useMemo(() => {
    const map = new Map<string, Line[]>();
    for (const line of lines) {
      const key = floorKey(line.facilityId, line.floorId);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(line);
    }
    return map;
  }, [lines]);

  const filteredFacilities = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    if (!q) return facilities;

    return facilities.filter((facility) => {
      const facilityHit =
        facility.facilityId.toLowerCase().includes(q) ||
        facility.facilityName.toLowerCase().includes(q);
      if (facilityHit) return true;

      const fs = floors.filter((f) => f.facilityId === facility.facilityId);
      for (const floor of fs) {
        const floorHit =
          floor.floorId.toLowerCase().includes(q) || floor.floorName.toLowerCase().includes(q);
        if (floorHit) return true;
        const ls = lines.filter(
          (l) => l.facilityId === facility.facilityId && l.floorId === floor.floorId,
        );
        for (const line of ls) {
          if (line.lineId.toLowerCase().includes(q) || line.lineName.toLowerCase().includes(q)) {
            return true;
          }
        }
      }
      return false;
    });
  }, [treeFilter, facilities, floors, lines]);

  const selectedSummary = useMemo(() => {
    if (selected.type === "facility") {
      const f = facilities.find((x) => x.facilityId === selected.facilityId);
      return {
        level: "工場",
        id: selected.facilityId,
        name: f?.facilityName ?? "",
        remark: f?.remark ?? "",
        updatedAt: f?.updatedAt ?? "",
      };
    }
    if (selected.type === "floor") {
      const f = floors.find(
        (x) => x.facilityId === selected.facilityId && x.floorId === selected.floorId,
      );
      return {
        level: "フロア",
        id: selected.floorId,
        name: f?.floorName ?? "",
        remark: f?.remark ?? "",
        updatedAt: f?.updatedAt ?? "",
      };
    }
    const l = lines.find(
      (x) =>
        x.facilityId === selected.facilityId &&
        x.floorId === selected.floorId &&
        x.lineId === selected.lineId,
    );
    if (selected.type === "line") {
      return {
        level: "ライン",
        id: selected.lineId,
        name: l?.lineName ?? "",
        remark: l?.remark ?? "",
        updatedAt: l?.updatedAt ?? "",
      };
    }
    const e = equipments.find(
      (x) =>
        x.facilityId === selected.facilityId &&
        x.floorId === selected.floorId &&
        x.lineId === selected.lineId &&
        x.equipmentId === selected.equipmentId,
    );
    return {
      level: "工場設備",
      id: selected.equipmentId,
      name: e?.equipmentName ?? "",
      remark: e?.remark ?? "",
      updatedAt: e?.updatedAt ?? "",
    };
  }, [selected, facilities, floors, lines, equipments]);
  const expiryAlertMessage = useMemo(() => {
    const now = new Date();
    const plus7 = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    let hasFuturePlan = false;
    try {
      const raw = localStorage.getItem(ORG_PLAN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Array<{ effectiveStart?: string }>;
        if (Array.isArray(parsed)) {
          hasFuturePlan = parsed.some((x) => {
            const t = new Date(String(x?.effectiveStart || ""));
            return !Number.isNaN(t.getTime()) && t > now;
          });
        }
      }
    } catch {
      hasFuturePlan = false;
    }
    if (hasFuturePlan) return "";
    const candidates = facilities
      .map((x) => ({ id: x.facilityId, name: x.facilityName, end: new Date(x.effectiveEnd) }))
      .filter((x) => !Number.isNaN(x.end.getTime()) && x.end > now && x.end <= plus7)
      .sort((a, b) => a.end.getTime() - b.end.getTime());
    if (candidates.length === 0) return "";
    const head = candidates[0];
    return `未来の計画設定が未登録です。${head.name} (${head.id}) は ${textFromIso(
      head.end.toISOString(),
    )} に期限切れ予定です。`;
  }, [facilities]);
  const isAllTreeOpened =
    facilities.length > 0 &&
    facilities.every((f) => expandedFacilities.includes(f.facilityId)) &&
    floors.every((f) => expandedFloors.includes(floorKey(f.facilityId, f.floorId)));

  const isTableChecked = (key: string) => checkedKeys.includes(key);
  const toggleTableChecked = (key: string) => {
    setCheckedKeys((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
  };

  const isFacilityExpanded = (facilityId: string) => expandedFacilities.includes(facilityId);
  const isFloorExpanded = (facilityId: string, floorId: string) =>
    expandedFloors.includes(floorKey(facilityId, floorId));

  const toggleFacilityExpand = (facilityId: string) => {
    setExpandedFacilities((prev) =>
      prev.includes(facilityId)
        ? prev.filter((x) => x !== facilityId)
        : [...prev, facilityId],
    );
  };
  const toggleFloorExpand = (facilityId: string, floorId: string) => {
    const key = floorKey(facilityId, floorId);
    setExpandedFloors((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
  };
  const expandAllTree = () => {
    setExpandedFacilities(facilities.map((f) => f.facilityId));
    setExpandedFloors(floors.map((f) => floorKey(f.facilityId, f.floorId)));
  };
  const collapseAllTree = () => {
    setExpandedFacilities([]);
    setExpandedFloors([]);
  };

  const openAddDialog = () => {
    const parentFacilityId =
      scopeAll ? facilities[0]?.facilityId ?? "" : selected.facilityId;
    const candidateFloors = floors.filter((f) => f.facilityId === parentFacilityId);
    const parentFloorId =
      scopeAll || selected.type === "facility"
        ? candidateFloors[0]?.floorId ?? ""
        : selected.floorId;
    setFormDialog({
      open: true,
      mode: "add",
      level: "facility",
      parentFacilityId,
      parentFloorId,
      parentLineId: "",
      id: "",
      name: "",
      remark: "",
      status: "active",
      error: "",
    });
  };

  const openEditDialogForNode = (node: SelectedNode) => {
    if (node.type === "facility") {
      const target = facilities.find((f) => f.facilityId === node.facilityId);
      if (!target) return;
      setFormDialog({
        open: true,
        mode: "edit",
        level: "facility",
        parentFacilityId: target.facilityId,
        parentFloorId: "",
        parentLineId: "",
        id: target.facilityId,
        name: target.facilityName,
        remark: target.remark,
        status: target.status,
        error: "",
      });
      return;
    }
    if (node.type === "floor") {
      const target = floors.find(
        (f) => f.facilityId === node.facilityId && f.floorId === node.floorId,
      );
      if (!target) return;
      setFormDialog({
        open: true,
        mode: "edit",
        level: "floor",
        parentFacilityId: target.facilityId,
        parentFloorId: target.floorId,
        parentLineId: "",
        id: target.floorId,
        name: target.floorName,
        remark: target.remark,
        status: target.status,
        error: "",
      });
      return;
    }
    if (node.type === "line") {
      const target = lines.find(
        (l) =>
          l.facilityId === node.facilityId &&
          l.floorId === node.floorId &&
          l.lineId === node.lineId,
      );
      if (!target) return;
      setFormDialog({
        open: true,
        mode: "edit",
        level: "line",
        parentFacilityId: target.facilityId,
        parentFloorId: target.floorId,
        parentLineId: target.lineId,
        id: target.lineId,
        name: target.lineName,
        remark: target.remark,
        status: target.status,
        error: "",
      });
      return;
    }
    const target = equipments.find(
      (e) =>
        e.facilityId === node.facilityId &&
        e.floorId === node.floorId &&
        e.lineId === node.lineId &&
        e.equipmentId === node.equipmentId,
    );
    if (!target) return;
    setFormDialog({
      open: true,
      mode: "edit",
      level: "equipment",
      parentFacilityId: target.facilityId,
      parentFloorId: target.floorId,
      parentLineId: target.lineId,
      id: target.equipmentId,
      name: target.equipmentName,
      remark: target.remark,
      status: target.status,
      error: "",
    });
  };
  const closeFormDialog = () => setFormDialog((prev) => ({ ...prev, open: false, error: "" }));

  const applySingleAdd = async (
    level: EntityLevel,
    idRaw: string,
    nameRaw: string,
    remarkRaw: string,
    parentFacilityRaw: string,
    parentFloorRaw: string,
    parentLineRaw: string,
    status: RunStatus = "active",
  ): Promise<string> => {
    const id = normalizeCode(idRaw);
    const name = nameRaw.trim();
    const remark = remarkRaw.trim();
    const parentFacilityId = normalizeCode(parentFacilityRaw);
    const parentFloorId = normalizeCode(parentFloorRaw);
    const parentLineId = normalizeCode(parentLineRaw);
    if (!id || !name) return "ID と 名前 は必須です。";
    const effectiveStart = isoNowDayStart();
    const effectiveEnd = isoFarFuture();
    try {
      if (level === "facility") {
        await createOrgMasterLocal({
          entityType: "FACILITY",
          facilityId: id,
          facilityName: name,
          effectiveStart,
          effectiveEnd,
          isActive: activeFromStatus(status),
          sortOrder: 0,
          remark,
        });
        return "";
      }
      if (!parentFacilityId) return "上位の工場を選択してください。";
      if (level === "floor") {
        await createOrgMasterLocal({
          entityType: "FLOOR",
          facilityId: parentFacilityId,
          floorId: id,
          floorName: name,
          effectiveStart,
          effectiveEnd,
          isActive: activeFromStatus(status),
          sortOrder: 0,
          remark,
        });
        return "";
      }

      if (!parentFloorId) return "上位のフロアを選択してください。";
      if (level === "line") {
        await createOrgMasterLocal({
          entityType: "LINE",
          facilityId: parentFacilityId,
          floorId: parentFloorId,
          lineId: id,
          lineName: name,
          effectiveStart,
          effectiveEnd,
          isActive: activeFromStatus(status),
          sortOrder: 0,
          remark,
        });
        return "";
      }
      if (!parentLineId) return "上位のラインを選択してください。";
      const exists = equipments.some(
        (e) =>
          e.facilityId === parentFacilityId &&
          e.floorId === parentFloorId &&
          e.lineId === parentLineId &&
          e.equipmentId === id,
      );
      if (exists) return "同一ラインに同じ設備IDが存在します。";
      const next = [
        ...equipments,
        {
          facilityId: parentFacilityId,
          floorId: parentFloorId,
          lineId: parentLineId,
          equipmentId: id,
          equipmentName: name,
          remark,
          status,
          updatedAt: textFromIso(new Date().toISOString()),
        },
      ];
      setEquipments(next);
      writeEquipmentsStore(next);
      return "";
    } catch (e: any) {
      return e?.message || "登録に失敗しました。";
    }
  };

  const submitFormDialog = async () => {
    if (formDialog.mode === "add") {
      const error = await applySingleAdd(
        formDialog.level,
        formDialog.id,
        formDialog.name,
        formDialog.remark,
        formDialog.parentFacilityId,
        formDialog.parentFloorId,
        formDialog.parentLineId,
        formDialog.status,
      );
      if (error) {
        setFormDialog((prev) => ({ ...prev, error }));
        return;
      }
      closeFormDialog();
      await reloadFromApi();
      return;
    }

    const id = normalizeCode(formDialog.id);
    const name = formDialog.name.trim();
    const remark = formDialog.remark.trim();
    if (!id || !name) {
      setFormDialog((prev) => ({ ...prev, error: "ID と 名前 は必須です。" }));
      return;
    }

    try {
      if (formDialog.level === "facility" && selected.type === "facility") {
        const target = facilities.find((f) => f.facilityId === selected.facilityId);
        if (!target) throw new Error("対象工場が見つかりません。");
        await updateOrgMasterLocal({
          entityType: "FACILITY",
          facilityId: selected.facilityId,
          facilityName: name,
          effectiveStart: target.effectiveStart,
          effectiveEnd: target.effectiveEnd,
          isActive: activeFromStatus(formDialog.status),
          sortOrder: 0,
          remark,
        });
      } else if (formDialog.level === "floor" && selected.type === "floor") {
        const target = floors.find(
          (f) => f.facilityId === selected.facilityId && f.floorId === selected.floorId,
        );
        if (!target) throw new Error("対象フロアが見つかりません。");
        await updateOrgMasterLocal({
          entityType: "FLOOR",
          facilityId: selected.facilityId,
          floorId: selected.floorId,
          floorName: name,
          effectiveStart: target.effectiveStart,
          effectiveEnd: target.effectiveEnd,
          isActive: activeFromStatus(formDialog.status),
          sortOrder: 0,
          remark,
        });
      } else if (formDialog.level === "line" && selected.type === "line") {
        const target = lines.find(
          (l) =>
            l.facilityId === selected.facilityId &&
            l.floorId === selected.floorId &&
            l.lineId === selected.lineId,
        );
        if (!target) throw new Error("対象ラインが見つかりません。");
        await updateOrgMasterLocal({
          entityType: "LINE",
          facilityId: selected.facilityId,
          floorId: selected.floorId,
          lineId: selected.lineId,
          lineName: name,
          effectiveStart: target.effectiveStart,
          effectiveEnd: target.effectiveEnd,
          isActive: activeFromStatus(formDialog.status),
          sortOrder: 0,
          remark,
        });
      } else if (formDialog.level === "equipment" && selected.type === "equipment") {
        const idx = equipments.findIndex(
          (e) =>
            e.facilityId === selected.facilityId &&
            e.floorId === selected.floorId &&
            e.lineId === selected.lineId &&
            e.equipmentId === selected.equipmentId,
        );
        if (idx < 0) throw new Error("対象設備が見つかりません。");
        const next = [...equipments];
        next[idx] = {
          ...next[idx],
          equipmentName: name,
          remark,
          status: formDialog.status,
          updatedAt: textFromIso(new Date().toISOString()),
        };
        setEquipments(next);
        writeEquipmentsStore(next);
      }
      closeFormDialog();
      await reloadFromApi();
    } catch (e: any) {
      setFormDialog((prev) => ({ ...prev, error: e?.message || "更新に失敗しました。" }));
    }
  };

  const deletePreviewLines = useMemo(() => {
    const out: string[] = [];
    const fac = new Set<string>();
    const fl = new Set<string>();
    const ln = new Set<string>();
    const eq = new Set<string>();
    for (const key of checkedKeys) {
      const p = key.split("|");
      if (p[0] === "facility" && p[1]) fac.add(p[1]);
      if (p[0] === "floor" && p[1] && p[2]) fl.add(floorKey(p[1], p[2]));
      if (p[0] === "line" && p[1] && p[2] && p[3]) ln.add(`${p[1]}|${p[2]}|${p[3]}`);
      if (p[0] === "equipment" && p[1] && p[2] && p[3] && p[4]) eq.add(`${p[1]}|${p[2]}|${p[3]}|${p[4]}`);
    }

    for (const fid of fac) {
      const facility = facilities.find((f) => f.facilityId === fid);
      out.push(`工場: ${facility?.facilityName ?? "(未登録)"} (${fid})`);
      const fs = floors.filter((f) => f.facilityId === fid);
      for (const floor of fs) {
        out.push(`  └ フロア: ${floor.floorName} (${floor.floorId})`);
        const ls = lines.filter((l) => l.facilityId === fid && l.floorId === floor.floorId);
        for (const line of ls) {
          out.push(`      └ ライン: ${line.lineName} (${line.lineId})`);
          const es = equipments.filter(
            (e) => e.facilityId === line.facilityId && e.floorId === line.floorId && e.lineId === line.lineId,
          );
          for (const e of es) out.push(`          └ 設備: ${e.equipmentName} (${e.equipmentId})`);
        }
      }
    }
    for (const key of fl) {
      const [fid, flid] = key.split("::");
      if (fac.has(fid)) continue;
      const floor = floors.find((f) => f.facilityId === fid && f.floorId === flid);
      out.push(`フロア: ${floor?.floorName ?? "(未登録)"} (${flid})`);
      const ls = lines.filter((l) => l.facilityId === fid && l.floorId === flid);
      for (const line of ls) {
        out.push(`  └ ライン: ${line.lineName} (${line.lineId})`);
        const es = equipments.filter(
          (e) => e.facilityId === line.facilityId && e.floorId === line.floorId && e.lineId === line.lineId,
        );
        for (const e of es) out.push(`      └ 設備: ${e.equipmentName} (${e.equipmentId})`);
      }
    }
    for (const key of ln) {
      const [fid, flid, lid] = key.split("|");
      if (fac.has(fid) || fl.has(floorKey(fid, flid))) continue;
      const line = lines.find((l) => l.facilityId === fid && l.floorId === flid && l.lineId === lid);
      out.push(`ライン: ${line?.lineName ?? "(未登録)"} (${lid})`);
      const es = equipments.filter((e) => e.facilityId === fid && e.floorId === flid && e.lineId === lid);
      for (const e of es) out.push(`  └ 設備: ${e.equipmentName} (${e.equipmentId})`);
    }
    for (const key of eq) {
      const [fid, flid, lid, eid] = key.split("|");
      if (fac.has(fid) || fl.has(floorKey(fid, flid)) || ln.has(`${fid}|${flid}|${lid}`)) continue;
      const e = equipments.find(
        (x) => x.facilityId === fid && x.floorId === flid && x.lineId === lid && x.equipmentId === eid,
      );
      out.push(`設備: ${e?.equipmentName ?? "(未登録)"} (${eid})`);
    }
    return out;
  }, [checkedKeys, facilities, floors, lines, equipments]);

  const executeBulkDelete = async () => {
    if (checkedKeys.length === 0) return;
    try {
      const targets: Array<Record<string, string>> = [];
      const equipmentKeys: Array<{ facilityId: string; floorId: string; lineId: string; equipmentId: string }> = [];
      for (const key of checkedKeys) {
        const p = key.split("|");
        if (p[0] === "facility" && p[1]) {
          const t = facilities.find((f) => f.facilityId === p[1]);
          if (t) {
            targets.push({
              entityType: "FACILITY",
              facilityId: t.facilityId,
              effectiveStart: t.effectiveStart,
            });
          }
        }
        if (p[0] === "floor" && p[1] && p[2]) {
          const t = floors.find((f) => f.facilityId === p[1] && f.floorId === p[2]);
          if (t) {
            targets.push({
              entityType: "FLOOR",
              facilityId: t.facilityId,
              floorId: t.floorId,
              effectiveStart: t.effectiveStart,
            });
          }
        }
        if (p[0] === "line" && p[1] && p[2] && p[3]) {
          const t = lines.find(
            (l) => l.facilityId === p[1] && l.floorId === p[2] && l.lineId === p[3],
          );
          if (t) {
            targets.push({
              entityType: "LINE",
              facilityId: t.facilityId,
              floorId: t.floorId,
              lineId: t.lineId,
              effectiveStart: t.effectiveStart,
            });
          }
        }
        if (p[0] === "equipment" && p[1] && p[2] && p[3] && p[4]) {
          equipmentKeys.push({
            facilityId: p[1],
            floorId: p[2],
            lineId: p[3],
            equipmentId: p[4],
          });
        }
      }
      if (targets.length > 0) {
        await deleteOrgMastersLocal(targets as any);
      }
      let nextEquipments = equipments.filter((e) => {
        const byFacility = targets.some((t) => t.entityType === "FACILITY" && t.facilityId === e.facilityId);
        if (byFacility) return false;
        const byFloor = targets.some(
          (t) => t.entityType === "FLOOR" && t.facilityId === e.facilityId && t.floorId === e.floorId,
        );
        if (byFloor) return false;
        const byLine = targets.some(
          (t) =>
            t.entityType === "LINE" &&
            t.facilityId === e.facilityId &&
            t.floorId === e.floorId &&
            t.lineId === e.lineId,
        );
        if (byLine) return false;
        return true;
      });
      if (equipmentKeys.length > 0) {
        nextEquipments = nextEquipments.filter(
          (e) =>
            !equipmentKeys.some(
              (k) =>
                k.facilityId === e.facilityId &&
                k.floorId === e.floorId &&
                k.lineId === e.lineId &&
                k.equipmentId === e.equipmentId,
            ),
        );
      }
      setEquipments(nextEquipments);
      writeEquipmentsStore(nextEquipments);
      setCheckedKeys([]);
      setDeleteConfirmOpen(false);
      await reloadFromApi();
    } catch (e: any) {
      setApiError(e?.message || "削除に失敗しました。");
    }
  };

  const executePeriodExtend = async () => {
    const nextEnd = toUtcIsoFromLocalInput(extendEndAtLocal);
    if (!nextEnd) {
      setApiError("延長後の期限を入力してください。");
      return;
    }
    if (scopeAll || selected.type !== "facility" || !selected.facilityId) {
      setApiError("期間延長は工場を選択した状態で実行してください。");
      return;
    }
    try {
      await extendFacilityEndLocal(selected.facilityId, nextEnd);
      setExtendDialogOpen(false);
      setExtendEndAtLocal("");
      await reloadFromApi();
    } catch (e: any) {
      setApiError(e?.message || "期間延長に失敗しました。");
    }
  };

  const submitCsvAdd = async () => {
    if (!csvDialog.csvText.trim()) {
      setCsvDialog((prev) => ({ ...prev, error: "CSVデータが空、または1件も読み込めません。" }));
      return;
    }
    try {
      const data = await previewCsvLocal(csvDialog.csvText);
      const invalid = data.invalid || [];
      if (invalid.length > 0) {
        setCsvDialog((prev) => ({
          ...prev,
          error: `CSVに不正行があります（${invalid.length}件）。先頭: ${invalid[0]?.reason || ""}`,
        }));
        return;
      }
      const toCreateCount = (data.toCreate || []).length;
      const toUpdateCount = (data.toUpdate || []).length;
      const unchangedCount = (data.unchanged || []).length;
      const token = data.previewToken || "";
      if (!token) {
        setCsvDialog((prev) => ({ ...prev, error: "previewToken の取得に失敗しました。" }));
        return;
      }
      const ok = window.confirm(
        `CSV適用を実行します。\n新規: ${toCreateCount}件\n更新: ${toUpdateCount}件\n変更なし: ${unchangedCount}件`,
      );
      if (!ok) return;
      await applyCsvPreviewLocal(token);
      setCsvDialog({ open: false, csvText: "", error: "" });
      await reloadFromApi();
    } catch (e: any) {
      setCsvDialog((prev) => ({ ...prev, error: e?.message || "CSV適用に失敗しました。" }));
    }
  };

  const availableFloors = floors.filter((f) => f.facilityId === formDialog.parentFacilityId);
  const availableLines = lines.filter(
    (l) => l.facilityId === formDialog.parentFacilityId && l.floorId === formDialog.parentFloorId,
  );
  const isAddMode = formDialog.mode === "add";
  const tableRows = useMemo(() => {
    const rows: Array<{
      key: string;
      kind: EntityLevel;
      name: string;
      code: string;
      belongs: string;
      remark: string;
      status: RunStatus;
      node: SelectedNode;
    }> = [];

    for (const f of facilities) {
      rows.push({
        key: `facility|${f.facilityId}`,
        kind: "facility",
        name: f.facilityName,
        code: f.facilityId,
        belongs: "-",
        remark: f.remark,
        status: f.status,
        node: { type: "facility", facilityId: f.facilityId },
      });
    }
    for (const f of floors) {
      const parent = facilities.find((x) => x.facilityId === f.facilityId);
      rows.push({
        key: `floor|${f.facilityId}|${f.floorId}`,
        kind: "floor",
        name: f.floorName,
        code: f.floorId,
        belongs: parent ? `${parent.facilityName}` : f.facilityId,
        remark: f.remark,
        status: f.status,
        node: { type: "floor", facilityId: f.facilityId, floorId: f.floorId },
      });
    }
    for (const l of lines) {
      const parentFacility = facilities.find((x) => x.facilityId === l.facilityId);
      const parentFloor = floors.find((x) => x.facilityId === l.facilityId && x.floorId === l.floorId);
      rows.push({
        key: `line|${l.facilityId}|${l.floorId}|${l.lineId}`,
        kind: "line",
        name: l.lineName,
        code: l.lineId,
        belongs: `${parentFacility?.facilityName ?? l.facilityId} / ${parentFloor?.floorName ?? l.floorId}`,
        remark: l.remark,
        status: l.status,
        node: { type: "line", facilityId: l.facilityId, floorId: l.floorId, lineId: l.lineId },
      });
    }
    for (const e of equipments) {
      const parentFacility = facilities.find((x) => x.facilityId === e.facilityId);
      const parentFloor = floors.find((x) => x.facilityId === e.facilityId && x.floorId === e.floorId);
      const parentLine = lines.find((x) => x.facilityId === e.facilityId && x.floorId === e.floorId && x.lineId === e.lineId);
      rows.push({
        key: `equipment|${e.facilityId}|${e.floorId}|${e.lineId}|${e.equipmentId}`,
        kind: "equipment",
        name: e.equipmentName,
        code: e.equipmentId,
        belongs: `${parentFacility?.facilityName ?? e.facilityId} / ${parentFloor?.floorName ?? e.floorId} / ${parentLine?.lineName ?? e.lineId}`,
        remark: e.remark,
        status: e.status,
        node: {
          type: "equipment",
          facilityId: e.facilityId,
          floorId: e.floorId,
          lineId: e.lineId,
          equipmentId: e.equipmentId,
        },
      });
    }

    let out = rows;
    if (!scopeAll) {
      if (selected.type === "facility") {
        out = out.filter(
          (r) =>
            r.node.type === "facility"
              ? r.node.facilityId === selected.facilityId
              : r.node.facilityId === selected.facilityId,
        );
      } else if (selected.type === "floor") {
        out = out.filter((r) => {
          if (r.node.type === "facility") return false;
          if (r.node.type === "floor")
            return r.node.facilityId === selected.facilityId && r.node.floorId === selected.floorId;
          return r.node.facilityId === selected.facilityId && r.node.floorId === selected.floorId;
        });
      } else if (selected.type === "line") {
        out = out.filter(
          (r) =>
            (r.node.type === "line" || r.node.type === "equipment") &&
            r.node.facilityId === selected.facilityId &&
            r.node.floorId === selected.floorId &&
            r.node.lineId === selected.lineId,
        );
      } else {
        out = out.filter(
          (r) =>
            r.node.type === "equipment" &&
            r.node.facilityId === selected.facilityId &&
            r.node.floorId === selected.floorId &&
            r.node.lineId === selected.lineId &&
            r.node.equipmentId === selected.equipmentId,
        );
      }
    }

    if (tableKind !== "all") out = out.filter((r) => r.kind === tableKind);
    const q = tableQuery.trim().toLowerCase();
    if (q) {
      out = out.filter((r) =>
        [r.name, r.code, r.remark, r.belongs].join(" ").toLowerCase().includes(q),
      );
    }

    return out;
  }, [facilities, floors, lines, equipments, scopeAll, selected, tableKind, tableQuery]);
  const visibleTableKeys = useMemo(() => tableRows.map((r) => r.key), [tableRows]);
  const allVisibleChecked =
    visibleTableKeys.length > 0 && visibleTableKeys.every((k) => checkedKeys.includes(k));
  const toggleAllVisibleTableChecked = () => {
    if (allVisibleChecked) {
      setCheckedKeys((prev) => prev.filter((k) => !visibleTableKeys.includes(k)));
      return;
    }
    setCheckedKeys((prev) => Array.from(new Set([...prev, ...visibleTableKeys])));
  };

  return (
    <div className="hierPage">
      <div className="hierHeader">
        <h1 className="hierTitle">【稼働中】工場マスタ管理</h1>
        {loading ? <p className="hierSub">読み込み中...</p> : null}
        {apiError ? <p className="hierErrorText">{apiError}</p> : null}
        {expiryAlertMessage ? <p className="hierAlertText">{expiryAlertMessage}</p> : null}
      </div>

      <section className="hierTreeCard">
        <div className="hierPanelHead">
          <h2 className="hierPanelTitle">
            工場構成管理
            <span className="hierPanelCount">登録数: {facilities.length + floors.length + lines.length + equipments.length}</span>
          </h2>
          <div className="hierPanelActions">
            <button className="hierBtn" type="button" onClick={() => setTreeCollapsed((v) => !v)}>
              {treeCollapsed ? "ツリーを開く" : "ツリーをたたむ"}
            </button>
          </div>
        </div>

        <div className={`hierLayout ${treeCollapsed ? "is-tree-collapsed" : ""}`}>
          <div className="hierTreeList">
            {!treeCollapsed ? (
              <>
            <div className="hierSearchWrap">
              <label className="hierSearchLabel">
                <span className="hierSearchLabelText">ツリー内検索</span>
                <input
                  className="hierInput"
                  value={treeFilter}
                  onChange={(e) => setTreeFilter(e.target.value)}
                  placeholder="例: matsuo / 1F / Aライン"
                />
              </label>
              <div className="hierSummaryPill">
                工場 {filteredFacilities.length} 件 / フロア {floors.length} 件 / ライン {lines.length} 件 / 設備 {equipments.length} 件
              </div>
            </div>
            <div className={`hierNode hierNodeFacility ${scopeAll ? "is-selected" : ""}`}>
              <button type="button" className="hierExpandBtn">•</button>
              <button
                type="button"
                className="hierNodeMain"
                onClick={() => setScopeAll(true)}
              >
                <span className="hierNodeLabel">全体（全工場／フロア／ライン）</span>
              </button>
              <div className="hierMiniActions">
                <button
                  className="hierMiniBtn"
                  type="button"
                  onClick={() => (isAllTreeOpened ? collapseAllTree() : expandAllTree())}
                >
                  {isAllTreeOpened ? "たたむ" : "開く"}
                </button>
              </div>
            </div>
            {filteredFacilities.map((facility) => {
            const floorsInFacility = floorsByFacility.get(facility.facilityId) ?? [];
            const expandedFacility = isFacilityExpanded(facility.facilityId);
            const selectedFacilityNode =
              !scopeAll && selected.type === "facility" && selected.facilityId === facility.facilityId;
            return (
              <div className="hierNodeGroup" key={facility.facilityId}>
                <div className={`hierNode hierNodeFacility ${selectedFacilityNode ? "is-selected" : ""}`}>
                  <button
                    type="button"
                    className={`hierExpandBtn ${expandedFacility ? "is-open" : ""}`}
                    onClick={() => toggleFacilityExpand(facility.facilityId)}
                  >
                    ▸
                  </button>
                  <button
                    type="button"
                    className="hierNodeMain"
                    onClick={() => {
                      setScopeAll(false);
                      setSelected({ type: "facility", facilityId: facility.facilityId });
                    }}
                  >
                    <span className="hierNodeLabel">
                      {facility.facilityName}
                    </span>
                    <span className="hierCountBadge">全{floorsInFacility.length}フロア</span>
                  </button>
                </div>

                <div className={`hierCollapse ${expandedFacility ? "is-open" : ""}`}>
                  <div className="hierNodeChildren">
                    {floorsInFacility.map((floor) => {
                      const expandedFloor = isFloorExpanded(
                        facility.facilityId,
                        floor.floorId,
                      );
                      const selectedFloorNode =
                        !scopeAll &&
                        selected.type === "floor" &&
                        selected.facilityId === facility.facilityId &&
                        selected.floorId === floor.floorId;
                      const linesInFloor =
                        linesByFloor.get(floorKey(facility.facilityId, floor.floorId)) ?? [];
                      return (
                        <div
                          className="hierNodeGroup"
                          key={`${facility.facilityId}-${floor.floorId}`}
                        >
                          <div
                            className={`hierNode hierNodeFloor ${selectedFloorNode ? "is-selected" : ""}`}
                          >
                            <button
                              type="button"
                              className={`hierExpandBtn ${expandedFloor ? "is-open" : ""}`}
                              onClick={() =>
                                toggleFloorExpand(facility.facilityId, floor.floorId)
                              }
                            >
                              ▸
                            </button>
                            <button
                              type="button"
                              className="hierNodeMain"
                              onClick={() => {
                                setScopeAll(false);
                                setSelected({
                                  type: "floor",
                                  facilityId: facility.facilityId,
                                  floorId: floor.floorId,
                                });
                              }}
                              >
                                <span className="hierNodeLabel">
                                  {floor.floorName}
                                </span>
                                <span className="hierCountBadge">
                                  全{linesInFloor.length}ライン
                              </span>
                            </button>
                          </div>

                          <div className={`hierCollapse ${expandedFloor ? "is-open" : ""}`}>
                            <div className="hierNodeChildren">
                              {linesInFloor.map((line) => {
                                const selectedLineNode =
                                  !scopeAll &&
                                  selected.type === "line" &&
                                  selected.facilityId === line.facilityId &&
                                  selected.floorId === line.floorId &&
                                  selected.lineId === line.lineId;
                                return (
                                  <div
                                    className={`hierNode hierNodeLine ${selectedLineNode ? "is-selected" : ""}`}
                                    key={`${line.facilityId}-${line.floorId}-${line.lineId}`}
                                  >
                                    <span className="hierLeafDot" />
                                    <button
                                      type="button"
                                      className="hierNodeMain"
                                      onClick={() => {
                                        setScopeAll(false);
                                        setSelected({
                                          type: "line",
                                          facilityId: line.facilityId,
                                          floorId: line.floorId,
                                          lineId: line.lineId,
                                        });
                                      }}
                                    >
                                      <span className="hierNodeLabel">
                                        {line.lineName}
                                      </span>
                                      <span className="hierCountBadge">
                                        設備{
                                          equipments.filter(
                                            (e) =>
                                              e.facilityId === line.facilityId &&
                                              e.floorId === line.floorId &&
                                              e.lineId === line.lineId,
                                          ).length
                                        }台
                                      </span>
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
            })}
              </>
            ) : null}
          </div>

          <aside className="hierDetailPane">
            <div className="hierDetailCard">
              <div className="hierMasterHead">
                <h3 className="hierDetailTitle">マスター一覧</h3>
                <span className="hierMasterScope">
                  表示対象: {scopeAll ? "すべて" : `${selectedSummary.level} (${selectedSummary.id})`}
                </span>
              </div>
              <div className="hierMasterActions">
                <button className="hierBtn hierBtnPrimary" type="button" onClick={openAddDialog}>
                  登録
                </button>
                <button
                  className="hierBtn hierBtnDanger"
                  type="button"
                  onClick={() => setDeleteConfirmOpen(true)}
                >
                  一括削除
                </button>
                <button
                  className="hierBtn hierBtnPrimary"
                  type="button"
                  onClick={() => setCsvDialog({ open: true, csvText: "", error: "" })}
                >
                  CSV一括登録
                </button>
                <button
                  className="hierBtn"
                  type="button"
                  onClick={() => {
                    const header = ["種別", "名称", "ID", "所属", "備考"];
                    const rows = tableRows.map((r) => [
                      r.kind === "facility"
                        ? "工場"
                        : r.kind === "floor"
                          ? "フロア"
                          : r.kind === "line"
                            ? "ライン"
                            : "工場設備",
                      r.name,
                      r.code,
                      r.belongs,
                      r.remark || "",
                    ]);
                    const csv = [header, ...rows].map((cols) => cols.map(csvEscape).join(",")).join("\n");
                    downloadText("org-master-visible.csv", csv);
                  }}
                >
                  CSV出力
                </button>
                {!scopeAll && selected.type === "facility" ? (
                  <button className="hierBtn" type="button" onClick={() => setExtendDialogOpen(true)}>
                    期間延長
                  </button>
                ) : null}
              </div>
              <div className="hierFilterRow">
                <label className="hierModalRow">
                  <span className="hierModalLabelText">検索（名称 / コード / 備考）</span>
                  <input
                    className="hierInput"
                    value={tableQuery}
                    onChange={(e) => setTableQuery(e.target.value)}
                    placeholder="例: 東日本 / A-01 / 検査"
                  />
                </label>
                <label className="hierModalRow">
                  <span className="hierModalLabelText">種別</span>
                  <select
                    className="hierInput"
                    value={tableKind}
                    onChange={(e) => setTableKind(e.target.value as "all" | EntityLevel)}
                  >
                    <option value="all">すべて</option>
                    <option value="facility">工場</option>
                    <option value="floor">フロア</option>
                    <option value="line">ライン</option>
                    <option value="equipment">工場設備</option>
                  </select>
                </label>
                <div />
                <div className="hierModalActions">
                  <button
                    className="hierBtn"
                    type="button"
                    onClick={() => {
                      setTableQuery("");
                      setTableKind("all");
                    }}
                  >
                    クリア
                  </button>
                </div>
              </div>

              <div className="hierTableWrap">
                <table className="hierTable">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          checked={allVisibleChecked}
                          onChange={toggleAllVisibleTableChecked}
                          aria-label="表示行を全選択"
                        />
                      </th>
                      <th>種別</th>
                      <th>名称</th>
                      <th>ID</th>
                      <th>所属</th>
                      <th>備考</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="hierEmptyCell">表示対象がありません</td>
                      </tr>
                    ) : null}
                    {tableRows.map((r) => (
                      <tr key={r.key}>
                        <td>
                          <input
                            type="checkbox"
                            checked={isTableChecked(r.key)}
                            onChange={() => toggleTableChecked(r.key)}
                            aria-label={`${r.name}を選択`}
                          />
                        </td>
                        <td>
                          {r.kind === "facility"
                            ? "工場"
                            : r.kind === "floor"
                              ? "フロア"
                              : r.kind === "line"
                                ? "ライン"
                                : "工場設備"}
                        </td>
                        <td>{r.name}</td>
                        <td>{r.code}</td>
                        <td>{r.belongs}</td>
                        <td>{r.remark || "-"}</td>
                        <td>
                          <div className="hierRowActions">
                            <button
                              type="button"
                              className="hierBtn"
                              onClick={() => {
                                setScopeAll(false);
                                setSelected(r.node);
                                openEditDialogForNode(r.node);
                              }}
                            >
                              編集
                            </button>
                            <button
                              type="button"
                              className="hierBtn hierBtnDanger"
                              onClick={() => {
                                setCheckedKeys([r.key]);
                                setDeleteConfirmOpen(true);
                              }}
                            >
                              削除
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </aside>
        </div>
      </section>

      <Modal
        open={formDialog.open}
        title={formDialog.mode === "add" ? "追加" : "編集"}
        onClose={closeFormDialog}
      >
        <div className="hierModalBody">
          {isAddMode ? (
            <label className="hierModalRow">
              <span className="hierModalLabelText">
                対象 <span className="hierRequired">*</span>
              </span>
              <select
                className="hierInput"
                value={formDialog.level}
                onChange={(e) =>
                  setFormDialog((prev) => ({
                    ...prev,
                    level: e.target.value as EntityLevel,
                    error: "",
                  }))
                }
              >
                <option value="facility">工場</option>
                <option value="floor">フロア</option>
                <option value="line">ライン</option>
                <option value="equipment">工場設備</option>
              </select>
            </label>
          ) : null}

          {isAddMode && formDialog.level === "floor" ? (
            <div className="hierModalGrid hierModalGrid2">
              <label className="hierModalRow">
                <span className="hierModalLabelText">
                  工場 <span className="hierRequired">*</span>
                </span>
                <select
                  className="hierInput"
                  value={formDialog.parentFacilityId}
                  onChange={(e) =>
                    setFormDialog((prev) => ({
                      ...prev,
                      parentFacilityId: e.target.value,
                      error: "",
                    }))
                  }
                >
                  <option value="">選択してください</option>
                  {facilities.map((f) => (
                    <option key={f.facilityId} value={f.facilityId}>
                      {f.facilityName} ({f.facilityId})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          {isAddMode && formDialog.level === "line" ? (
            <div className="hierModalGrid hierModalGrid2">
              <label className="hierModalRow">
                <span className="hierModalLabelText">
                  工場 <span className="hierRequired">*</span>
                </span>
                <select
                  className="hierInput"
                  value={formDialog.parentFacilityId}
                  onChange={(e) =>
                    setFormDialog((prev) => {
                      const nextFacility = e.target.value;
                      const nextFloors = floors.filter((f) => f.facilityId === nextFacility);
                      return {
                        ...prev,
                        parentFacilityId: nextFacility,
                        parentFloorId: nextFloors[0]?.floorId ?? "",
                        parentLineId: "",
                        error: "",
                      };
                    })
                  }
                >
                  <option value="">選択してください</option>
                  {facilities.map((f) => (
                    <option key={f.facilityId} value={f.facilityId}>
                      {f.facilityName} ({f.facilityId})
                    </option>
                  ))}
                </select>
              </label>
              <label className="hierModalRow">
                <span className="hierModalLabelText">
                  フロア <span className="hierRequired">*</span>
                </span>
                <select
                  className="hierInput"
                  value={formDialog.parentFloorId}
                  onChange={(e) =>
                    setFormDialog((prev) => ({
                      ...prev,
                      parentFloorId: e.target.value,
                      parentLineId: "",
                      error: "",
                    }))
                  }
                >
                  <option value="">選択してください</option>
                  {availableFloors.map((f) => (
                    <option key={`${f.facilityId}-${f.floorId}`} value={f.floorId}>
                      {f.floorName} ({f.floorId})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          {isAddMode && formDialog.level === "equipment" ? (
            <div className="hierModalGrid hierModalGrid3">
              <label className="hierModalRow">
                <span className="hierModalLabelText">
                  工場 <span className="hierRequired">*</span>
                </span>
                <select
                  className="hierInput"
                  value={formDialog.parentFacilityId}
                  onChange={(e) =>
                    setFormDialog((prev) => {
                      const nextFacility = e.target.value;
                      const nextFloors = floors.filter((f) => f.facilityId === nextFacility);
                      const nextFloorId = nextFloors[0]?.floorId ?? "";
                      const nextLines = lines.filter(
                        (l) => l.facilityId === nextFacility && l.floorId === nextFloorId,
                      );
                      return {
                        ...prev,
                        parentFacilityId: nextFacility,
                        parentFloorId: nextFloorId,
                        parentLineId: nextLines[0]?.lineId ?? "",
                        error: "",
                      };
                    })
                  }
                >
                  <option value="">選択してください</option>
                  {facilities.map((f) => (
                    <option key={f.facilityId} value={f.facilityId}>
                      {f.facilityName} ({f.facilityId})
                    </option>
                  ))}
                </select>
              </label>
              <label className="hierModalRow">
                <span className="hierModalLabelText">
                  フロア <span className="hierRequired">*</span>
                </span>
                <select
                  className="hierInput"
                  value={formDialog.parentFloorId}
                  onChange={(e) =>
                    setFormDialog((prev) => ({
                      ...prev,
                      parentFloorId: e.target.value,
                      parentLineId: "",
                      error: "",
                    }))
                  }
                >
                  <option value="">選択してください</option>
                  {availableFloors.map((f) => (
                    <option key={`${f.facilityId}-${f.floorId}`} value={f.floorId}>
                      {f.floorName} ({f.floorId})
                    </option>
                  ))}
                </select>
              </label>
              <label className="hierModalRow">
                <span className="hierModalLabelText">
                  ライン <span className="hierRequired">*</span>
                </span>
                <select
                  className="hierInput"
                  value={formDialog.parentLineId}
                  onChange={(e) =>
                    setFormDialog((prev) => ({
                      ...prev,
                      parentLineId: e.target.value,
                      error: "",
                    }))
                  }
                >
                  <option value="">選択してください</option>
                  {availableLines.map((l) => (
                    <option key={lineKey(l.facilityId, l.floorId, l.lineId)} value={l.lineId}>
                      {l.lineName} ({l.lineId})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          <div className="hierModalGrid hierModalGrid2">
            <label className="hierModalRow">
              <span className="hierModalLabelText">
                ID <span className="hierRequired">*</span>
              </span>
              <input
                className="hierInput"
                value={formDialog.id}
                onChange={(e) =>
                  setFormDialog((prev) => ({ ...prev, id: e.target.value, error: "" }))
                }
              />
            </label>
            <label className="hierModalRow">
              <span className="hierModalLabelText">
                名前 <span className="hierRequired">*</span>
              </span>
              <input
                className="hierInput"
                value={formDialog.name}
                onChange={(e) =>
                  setFormDialog((prev) => ({ ...prev, name: e.target.value, error: "" }))
                }
              />
            </label>
          </div>

          <label className="hierModalRow">
            <span className="hierModalLabelText">備考</span>
            <input
              className="hierInput"
              value={formDialog.remark}
              onChange={(e) =>
                setFormDialog((prev) => ({ ...prev, remark: e.target.value, error: "" }))
              }
              placeholder="任意"
            />
          </label>
          <label className="hierModalRow">
            <span className="hierModalLabelText">状態</span>
            <select
              className="hierInput"
              value={formDialog.status}
              onChange={(e) =>
                setFormDialog((prev) => ({ ...prev, status: e.target.value as RunStatus, error: "" }))
              }
            >
              <option value="active">稼働</option>
              <option value="stopped">停止</option>
            </select>
          </label>
          {formDialog.error ? <div className="hierErrorText">{formDialog.error}</div> : null}
          <div className="hierModalActions">
            <button className="hierBtn" type="button" onClick={closeFormDialog}>
              キャンセル
            </button>
            <button className="hierBtn hierBtnPrimary" type="button" onClick={submitFormDialog}>
              保存
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={deleteConfirmOpen}
        title="選択削除の確認"
        onClose={() => setDeleteConfirmOpen(false)}
      >
        <div className="hierModalBody">
          <div className="hierDeletePreview">
            <div className="hierDeleteTitle">削除対象一覧（配下含む）</div>
            {deletePreviewLines.length === 0 ? (
              <div className="hierDeleteLine">削除対象がありません。</div>
            ) : null}
            {deletePreviewLines.map((line, idx) => (
              <div className="hierDeleteLine" key={`${line}-${idx}`}>
                {line}
              </div>
            ))}
          </div>
          <div className="hierModalActions">
            <button className="hierBtn" type="button" onClick={() => setDeleteConfirmOpen(false)}>
              キャンセル
            </button>
            <button className="hierBtn hierBtnDanger" type="button" onClick={executeBulkDelete}>
              削除実行
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={csvDialog.open}
        title="CSV一括追加"
        onClose={() => setCsvDialog({ open: false, csvText: "", error: "" })}
      >
        <div className="hierModalBody">
          <div className="hierCsvHelp">
            ヘッダー:
            <code>entityType,facilityId,facilityName,floorId,floorName,lineId,lineName,effectiveStart,effectiveEnd,isActive,sortOrder,remark</code>
          </div>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const text = await readFileText(file);
                setCsvDialog((prev) => ({ ...prev, csvText: text, error: "" }));
              } catch {
                setCsvDialog((prev) => ({ ...prev, error: "CSVファイルの読み込みに失敗しました。" }));
              }
            }}
          />
          <textarea
            className="hierCsvText"
            value={csvDialog.csvText}
            onChange={(e) =>
              setCsvDialog((prev) => ({ ...prev, csvText: e.target.value, error: "" }))
            }
            placeholder={
              "例:\nentityType,facilityId,facilityName,floorId,floorName,lineId,lineName,effectiveStart,effectiveEnd,isActive,sortOrder,remark\nFACILITY,matsuo_2,松尾第2工場,,,,,2026-04-01T00:00:00Z,2099-12-31T23:59:59Z,true,1,新規工場\nFLOOR,matsuo_2,,3F,3階,,,2026-04-01T00:00:00Z,2099-12-31T23:59:59Z,true,2,動力フロア\nLINE,matsuo_2,,3F,,C,Cライン,2026-04-01T00:00:00Z,2099-12-31T23:59:59Z,true,3,測定対象ライン"
            }
          />
          {csvDialog.error ? <div className="hierErrorText">{csvDialog.error}</div> : null}
          <div className="hierModalActions">
            <button
              className="hierBtn"
              type="button"
              onClick={() => setCsvDialog({ open: false, csvText: "", error: "" })}
            >
              キャンセル
            </button>
            <button className="hierBtn hierBtnPrimary" type="button" onClick={submitCsvAdd}>
              一括追加実行
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={extendDialogOpen} title="期間延長" onClose={() => setExtendDialogOpen(false)}>
        <div className="hierModalBody">
          <div className="hierCsvHelp">
            選択した項目の有効期限（effectiveEnd）を一括で延長します。
          </div>
          <label className="hierModalRow">
            <span className="hierModalLabelText">延長後の有効期限</span>
            <input
              className="hierInput"
              type="datetime-local"
              value={extendEndAtLocal}
              onChange={(e) => setExtendEndAtLocal(e.target.value)}
            />
          </label>
          <div className="hierModalActions">
            <button className="hierBtn" type="button" onClick={() => setExtendDialogOpen(false)}>
              キャンセル
            </button>
            <button className="hierBtn hierBtnPrimary" type="button" onClick={executePeriodExtend}>
              延長実行
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
