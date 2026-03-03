import { useEffect, useMemo, useState } from "react";
import Modal from "../../components/ui/Modal";
import type { OrgMasterItem } from "../../lib/api";
import {
  ORG_PLAN_STORAGE_KEY,
  getCurrentSnapshot,
  overwriteCurrentSnapshot,
  type OrgCurrentData,
} from "./localOrgMockApi";
import "./facility-hierarchy.css";

type EntityType = "FACILITY" | "FLOOR" | "LINE";

type PlanRow = {
  entityType: EntityType;
  facilityId: string;
  facilityName: string;
  floorId: string;
  floorName: string;
  lineId: string;
  lineName: string;
  isActive: boolean;
  sortOrder: number;
  remark: string;
};

type Plan = {
  planId: string;
  facilityId: string;
  planName: string;
  effectiveStart: string;
  effectiveEnd: string;
  rows: PlanRow[];
  updatedAt: string;
};

type PlanForm = {
  open: boolean;
  facilityId: string;
  planName: string;
  startLocal: string;
  endLocal: string;
  copyFromCurrent: boolean;
  error: string;
};

const CSV_HEADER = "entityType,facilityId,facilityName,floorId,floorName,lineId,lineName,isActive,sortOrder,remark";

function textJst(iso?: string): string {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function toUtcIso(localText: string): string {
  if (!localText) return "";
  const d = new Date(localText);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().replace(".000Z", "Z");
}

async function readFileText(file: File): Promise<string> {
  return await file.text();
}

function rowKey(x: PlanRow): string {
  if (x.entityType === "FACILITY") return `FACILITY|${x.facilityId}`;
  if (x.entityType === "FLOOR") return `FLOOR|${x.facilityId}|${x.floorId}`;
  return `LINE|${x.facilityId}|${x.floorId}|${x.lineId}`;
}

function readPlans(): Plan[] {
  try {
    const raw = localStorage.getItem(ORG_PLAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Plan[]) : [];
  } catch {
    return [];
  }
}

function savePlans(v: Plan[]): void {
  localStorage.setItem(ORG_PLAN_STORAGE_KEY, JSON.stringify(v));
}

function floorKey(facilityId: string, floorId: string): string {
  return `${facilityId}::${floorId}`;
}

function startOfTomorrowJstUtc(): Date {
  const now = new Date();
  const jstNow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Tokyo" }));
  const jstTomorrow = new Date(
    jstNow.getFullYear(),
    jstNow.getMonth(),
    jstNow.getDate() + 1,
    0,
    0,
    0,
  );
  const utcMs = jstTomorrow.getTime() - 9 * 60 * 60 * 1000;
  return new Date(utcMs);
}

function overlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function currentFacilityEnd(snapshot: ReturnType<typeof getCurrentSnapshot>, facilityId: string): Date | null {
  const target = snapshot.facilities
    .filter((x) => x.facilityId === facilityId)
    .map((x) => new Date(x.effectiveEnd))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime())[0];
  return target || null;
}

function toPlanRows(items: OrgMasterItem[], facilityId: string): PlanRow[] {
  return items
    .filter((x) => x.facilityId === facilityId)
    .map((x) => ({
      entityType: x.entityType as EntityType,
      facilityId: String(x.facilityId || ""),
      facilityName: String(x.facilityName || ""),
      floorId: String(x.floorId || ""),
      floorName: String(x.floorName || ""),
      lineId: String(x.lineId || ""),
      lineName: String(x.lineName || ""),
      isActive: x.isActive !== false,
      sortOrder: Number(x.sortOrder || 0),
      remark: String(x.remark || ""),
    }));
}

export default function FacilityPlanManagementPage() {
  const [snapshot, setSnapshot] = useState<OrgCurrentData>(() => getCurrentSnapshot());
  const [plans, setPlans] = useState<Plan[]>([]);
  const [facilityFilter, setFacilityFilter] = useState("");
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [treeFilter, setTreeFilter] = useState("");
  const [tableQuery, setTableQuery] = useState("");
  const [tableType, setTableType] = useState<"all" | EntityType>("all");
  const [expandedFacilities, setExpandedFacilities] = useState<string[]>([]);
  const [expandedFloors, setExpandedFloors] = useState<string[]>([]);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [checkedKeys, setCheckedKeys] = useState<string[]>([]);
  const [scopeAll, setScopeAll] = useState(true);

  const [planForm, setPlanForm] = useState<PlanForm>({
    open: false,
    facilityId: "",
    planName: "",
    startLocal: "",
    endLocal: "",
    copyFromCurrent: true,
    error: "",
  });
  const [rowModalOpen, setRowModalOpen] = useState(false);
  const [rowDraft, setRowDraft] = useState<PlanRow>({
    entityType: "FACILITY",
    facilityId: "",
    facilityName: "",
    floorId: "",
    floorName: "",
    lineId: "",
    lineName: "",
    isActive: true,
    sortOrder: 0,
    remark: "",
  });
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [csvError, setCsvError] = useState("");
  const [monthOffset, setMonthOffset] = useState(0);
  const [focusDate, setFocusDate] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => {
    const base = getCurrentSnapshot();
    const targetFacilityId =
      base.facilities.find((x) => String(x.facilityId || "") === "matsuo_1")?.facilityId ||
      base.facilities[0]?.facilityId ||
      "";
    if (targetFacilityId) {
      const forcedCurrent: OrgCurrentData = {
        facilities: base.facilities.map((x) =>
          x.facilityId === targetFacilityId
            ? { ...x, effectiveStart: "2026-01-01T00:00:00Z", effectiveEnd: "2026-04-30T23:59:59Z" }
            : x,
        ),
        floors: base.floors.map((x) =>
          x.facilityId === targetFacilityId
            ? { ...x, effectiveStart: "2026-01-01T00:00:00Z", effectiveEnd: "2026-04-30T23:59:59Z" }
            : x,
        ),
        lines: base.lines.map((x) =>
          x.facilityId === targetFacilityId
            ? { ...x, effectiveStart: "2026-01-01T00:00:00Z", effectiveEnd: "2026-04-30T23:59:59Z" }
            : x,
        ),
      };
      overwriteCurrentSnapshot(forcedCurrent);
      setSnapshot(getCurrentSnapshot());
    } else {
      setSnapshot(base);
    }

    const loaded = readPlans();
    let seeded = loaded.filter((x) => x.facilityId !== targetFacilityId);
    if (targetFacilityId) {
      const source = getCurrentSnapshot();
      const now = new Date().toISOString().replace(".000Z", "Z");
      seeded = [
        ...seeded,
        {
          planId: "PLAN-SEED-202605",
          facilityId: targetFacilityId,
          planName: "計画1",
          effectiveStart: "2026-05-01T00:00:00Z",
          effectiveEnd: "2026-10-31T23:59:59Z",
          rows: toPlanRows([...source.facilities, ...source.floors, ...source.lines], targetFacilityId),
          updatedAt: now,
        },
        {
          planId: "PLAN-SEED-202611",
          facilityId: targetFacilityId,
          planName: "計画2",
          effectiveStart: "2026-11-01T00:00:00Z",
          effectiveEnd: "2027-03-15T23:59:59Z",
          rows: toPlanRows([...source.facilities, ...source.floors, ...source.lines], targetFacilityId),
          updatedAt: now,
        },
      ];
      savePlans(seeded);
    }
    setPlans(seeded);
    const f = targetFacilityId || snapshot.facilities[0]?.facilityId || "";
    setFacilityFilter(f);
    const candidates = seeded.filter((x) => x.facilityId === f);
    if (candidates[0]) setSelectedPlanId(candidates[0].planId);
  }, []);

  const facilities = useMemo(
    () =>
      snapshot.facilities.map((x) => ({
        facilityId: String(x.facilityId || ""),
        facilityName: String(x.facilityName || x.facilityId || ""),
      })),
    [snapshot.facilities],
  );

  const filteredPlans = useMemo(
    () => plans.filter((x) => (facilityFilter ? x.facilityId === facilityFilter : true)),
    [plans, facilityFilter],
  );
  const selectedPlan = useMemo(
    () => filteredPlans.find((x) => x.planId === selectedPlanId) || null,
    [filteredPlans, selectedPlanId],
  );

  const treeFacilities = useMemo(() => {
    if (!selectedPlan) return [];
    const map = new Map<string, { id: string; name: string; floors: Map<string, { id: string; name: string; lines: Array<{ id: string; name: string }> }> }>();
    for (const row of selectedPlan.rows) {
      if (!map.has(row.facilityId)) {
        map.set(row.facilityId, {
          id: row.facilityId,
          name: row.facilityName || row.facilityId,
          floors: new Map(),
        });
      }
      const f = map.get(row.facilityId)!;
      if (row.entityType !== "FACILITY") {
        if (!f.floors.has(row.floorId)) {
          f.floors.set(row.floorId, { id: row.floorId, name: row.floorName || row.floorId, lines: [] });
        }
      }
      if (row.entityType === "LINE") {
        const floor = f.floors.get(row.floorId)!;
        floor.lines.push({ id: row.lineId, name: row.lineName || row.lineId });
      }
    }
    return Array.from(map.values());
  }, [selectedPlan]);
  const filteredTreeFacilities = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    if (!q) return treeFacilities;
    return treeFacilities
      .map((f) => {
        const matchedFacility = `${f.name} ${f.id}`.toLowerCase().includes(q);
        const floors = Array.from(f.floors.values())
          .map((fl) => {
            const matchedFloor = `${fl.name} ${fl.id}`.toLowerCase().includes(q);
            const lines = fl.lines.filter((ln) => `${ln.name} ${ln.id}`.toLowerCase().includes(q));
            if (matchedFloor || lines.length > 0 || matchedFacility) return { ...fl, lines };
            return null;
          })
          .filter((x): x is { id: string; name: string; lines: Array<{ id: string; name: string }> } => !!x);
        if (matchedFacility || floors.length > 0) {
          return { ...f, floors: new Map(floors.map((x) => [x.id, x])) };
        }
        return null;
      })
      .filter(
        (x): x is { id: string; name: string; floors: Map<string, { id: string; name: string; lines: Array<{ id: string; name: string }> }> } =>
          !!x,
      );
  }, [treeFacilities, treeFilter]);

  const tableRows = useMemo(() => {
    if (!selectedPlan) return [];
    let out = selectedPlan.rows;
    if (tableType !== "all") out = out.filter((r) => r.entityType === tableType);
    const q = tableQuery.trim().toLowerCase();
    return out.filter((r) => {
      if (!q) return true;
      return [r.entityType, r.facilityId, r.facilityName, r.floorId, r.floorName, r.lineId, r.lineName, r.remark]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [selectedPlan, tableQuery, tableType]);
  const isAllTreeOpened =
    filteredTreeFacilities.length > 0 &&
    filteredTreeFacilities.every((f) => expandedFacilities.includes(f.id)) &&
    filteredTreeFacilities.every((f) =>
      Array.from(f.floors.keys()).every((floorId) => expandedFloors.includes(floorKey(f.id, floorId))),
    );
  const expandAllTree = () => {
    setExpandedFacilities(filteredTreeFacilities.map((f) => f.id));
    const allFloorKeys: string[] = [];
    for (const f of filteredTreeFacilities) {
      for (const floorId of f.floors.keys()) allFloorKeys.push(floorKey(f.id, floorId));
    }
    setExpandedFloors(allFloorKeys);
  };
  const collapseAllTree = () => {
    setExpandedFacilities([]);
    setExpandedFloors([]);
  };

  const planTimelineRows = useMemo(() => {
    if (!facilityFilter) return [];
    const curr = currentFacilityEnd(snapshot, facilityFilter);
    const currentStart = snapshot.facilities
      .filter((x) => x.facilityId === facilityFilter)
      .map((x) => new Date(String(x.effectiveStart || "")))
      .filter((d) => !Number.isNaN(d.getTime()))
      .sort((a, b) => a.getTime() - b.getTime())[0];
    const list: Array<{ label: string; start: Date; end: Date; kind: "current" | "plan" }> = [];
    if (curr && currentStart) list.push({ label: "稼働中", start: currentStart, end: curr, kind: "current" });
    for (const p of plans.filter((x) => x.facilityId === facilityFilter)) {
      const s = new Date(p.effectiveStart);
      const e = new Date(p.effectiveEnd);
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) continue;
      list.push({ label: p.planName, start: s, end: e, kind: "plan" });
    }
    return list.sort((a, b) => a.start.getTime() - b.start.getTime());
  }, [plans, facilityFilter, snapshot]);

  const timelineRange = useMemo(() => {
    if (planTimelineRows.length === 0) return null;
    const min = Math.min(...planTimelineRows.map((x) => x.start.getTime()));
    const max = Math.max(...planTimelineRows.map((x) => x.end.getTime()));
    return { min, max, span: Math.max(1, max - min) };
  }, [planTimelineRows]);
  const monthCells = useMemo(() => {
    if (!timelineRange) return [];
    const from = new Date(timelineRange.min);
    const to = new Date(timelineRange.max);
    const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1, 0, 0, 0));
    const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1, 0, 0, 0));
    const cells: Array<{ year: number; month: number; start: Date; end: Date }> = [];
    let cur = new Date(start);
    while (cur <= end) {
      const next = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1, 0, 0, 0));
      cells.push({
        year: cur.getUTCFullYear(),
        month: cur.getUTCMonth() + 1,
        start: new Date(cur),
        end: next,
      });
      cur = next;
    }
    return cells;
  }, [timelineRange]);
  const visibleMonthCount = 12;
  const focusOffset = useMemo(() => {
    if (monthCells.length === 0) return 0;
    const fd = new Date(`${focusDate}T00:00:00Z`);
    const idx = monthCells.findIndex((m) => fd >= m.start && fd < m.end);
    if (idx < 0) return 0;
    return Math.max(0, Math.min(Math.max(0, monthCells.length - visibleMonthCount), idx - 3));
  }, [monthCells, focusDate]);
  const clampedOffset = Math.min(
    Math.max(0, monthOffset || focusOffset),
    Math.max(0, monthCells.length - visibleMonthCount),
  );
  const visibleMonthCells = useMemo(
    () => monthCells.slice(clampedOffset, clampedOffset + visibleMonthCount),
    [monthCells, clampedOffset],
  );
  const visibleYearGroups = useMemo(() => {
    const groups: Array<{ year: number; span: number }> = [];
    for (const c of visibleMonthCells) {
      const last = groups[groups.length - 1];
      if (!last || last.year !== c.year) groups.push({ year: c.year, span: 1 });
      else last.span += 1;
    }
    return groups;
  }, [visibleMonthCells]);
  const visibleRange = useMemo(() => {
    if (visibleMonthCells.length === 0) return null;
    const s = visibleMonthCells[0].start.getTime();
    const e = visibleMonthCells[visibleMonthCells.length - 1].end.getTime();
    return { min: s, max: e, span: Math.max(1, e - s) };
  }, [visibleMonthCells]);
  const focusMarkerLeft = useMemo(() => {
    if (!visibleRange) return -1;
    const t = new Date(`${focusDate}T00:00:00Z`).getTime();
    if (Number.isNaN(t) || t < visibleRange.min || t > visibleRange.max) return -1;
    return ((t - visibleRange.min) / visibleRange.span) * 100;
  }, [visibleRange, focusDate]);

  const updatePlans = (next: Plan[]) => {
    setPlans(next);
    savePlans(next);
  };

  const openCreatePlan = () => {
    setPlanForm({
      open: true,
      facilityId: facilityFilter || facilities[0]?.facilityId || "",
      planName: "",
      startLocal: "",
      endLocal: "",
      copyFromCurrent: true,
      error: "",
    });
  };

  const createPlan = () => {
    const facilityId = planForm.facilityId;
    const planName = planForm.planName.trim();
    const startIso = toUtcIso(planForm.startLocal);
    const endIso = toUtcIso(planForm.endLocal);
    if (!facilityId || !planName || !startIso || !endIso) {
      setPlanForm((p) => ({ ...p, error: "工場・計画名・開始日・終了日は必須です。" }));
      return;
    }
    const s = new Date(startIso);
    const e = new Date(endIso);
    if (s >= e) {
      setPlanForm((p) => ({ ...p, error: "開始日は終了日より前にしてください。" }));
      return;
    }
    if (s < startOfTomorrowJstUtc()) {
      setPlanForm((p) => ({ ...p, error: "計画開始日は翌日以降のみ指定できます。" }));
      return;
    }
    const byFacility = plans.filter((x) => x.facilityId === facilityId);
    if (byFacility.length >= 2) {
      setPlanForm((p) => ({ ...p, error: "この工場の計画は最大2件までです。" }));
      return;
    }
    const currentEnd = currentFacilityEnd(snapshot, facilityId);
    if (currentEnd && s <= currentEnd) {
      setPlanForm((p) => ({
        ...p,
        error: `計画開始日は稼働中の有効期限(${textJst(currentEnd.toISOString())})より後にしてください。`,
      }));
      return;
    }
    for (const ex of byFacility) {
      const exS = new Date(ex.effectiveStart);
      const exE = new Date(ex.effectiveEnd);
      if (overlap(s, e, exS, exE)) {
        setPlanForm((p) => ({ ...p, error: "同一工場の既存計画と期間が重複しています。" }));
        return;
      }
    }

    const now = new Date().toISOString().replace(".000Z", "Z");
    const rows = planForm.copyFromCurrent
      ? toPlanRows([...snapshot.facilities, ...snapshot.floors, ...snapshot.lines], facilityId)
      : [];
    const next: Plan = {
      planId: `PLAN-${Date.now()}`,
      facilityId,
      planName,
      effectiveStart: startIso,
      effectiveEnd: endIso,
      rows,
      updatedAt: now,
    };
    const out = [...plans, next];
    updatePlans(out);
    setFacilityFilter(facilityId);
    setSelectedPlanId(next.planId);
    setPlanForm((p) => ({ ...p, open: false, error: "" }));
  };

  const deletePlan = () => {
    if (!selectedPlan) return;
    if (!window.confirm(`計画「${selectedPlan.planName}」を削除しますか？`)) return;
    const out = plans.filter((x) => x.planId !== selectedPlan.planId);
    updatePlans(out);
    const nextSelected = out.find((x) => x.facilityId === facilityFilter)?.planId || "";
    setSelectedPlanId(nextSelected);
    setCheckedKeys([]);
  };

  const saveRow = () => {
    if (!selectedPlan) return;
    const r = { ...rowDraft, facilityId: selectedPlan.facilityId };
    if (!r.facilityId) return;
    if (r.entityType === "FACILITY" && !r.facilityName) return;
    if (r.entityType === "FLOOR" && (!r.floorId || !r.floorName)) return;
    if (r.entityType === "LINE" && (!r.floorId || !r.lineId || !r.lineName)) return;
    const k = rowKey(r);
    const map = new Map<string, PlanRow>();
    for (const x of selectedPlan.rows) map.set(rowKey(x), x);
    map.set(k, r);
    const rows = Array.from(map.values());
    updatePlans(
      plans.map((x) => (x.planId === selectedPlan.planId ? { ...x, rows, updatedAt: new Date().toISOString().replace(".000Z", "Z") } : x)),
    );
    setRowModalOpen(false);
  };

  const deleteRows = () => {
    if (!selectedPlan || checkedKeys.length === 0) return;
    const rows = selectedPlan.rows.filter((x) => !checkedKeys.includes(rowKey(x)));
    updatePlans(
      plans.map((x) => (x.planId === selectedPlan.planId ? { ...x, rows, updatedAt: new Date().toISOString().replace(".000Z", "Z") } : x)),
    );
    setCheckedKeys([]);
  };
  const openEditRow = (r: PlanRow) => {
    setRowDraft({ ...r });
    setRowModalOpen(true);
  };
  const deleteSingleRow = (r: PlanRow) => {
    if (!selectedPlan) return;
    const k = rowKey(r);
    if (!window.confirm("この行を削除しますか？")) return;
    const rows = selectedPlan.rows.filter((x) => rowKey(x) !== k);
    updatePlans(
      plans.map((x) =>
        x.planId === selectedPlan.planId
          ? { ...x, rows, updatedAt: new Date().toISOString().replace(".000Z", "Z") }
          : x,
      ),
    );
    setCheckedKeys((prev) => prev.filter((x) => x !== k));
  };

  const applyCsv = () => {
    if (!selectedPlan) return;
    const lines = csvText.split(/\r?\n/).filter((x) => x.length > 0);
    if (lines.length < 2 || lines[0] !== CSV_HEADER) {
      setCsvError(`ヘッダーは ${CSV_HEADER} です。`);
      return;
    }
    const map = new Map<string, PlanRow>();
    for (const x of selectedPlan.rows) map.set(rowKey(x), x);
    for (let i = 1; i < lines.length; i += 1) {
      const c = lines[i].split(",");
      if (c.length < 10) continue;
      const entityType = String(c[0] || "").trim().toUpperCase() as EntityType;
      if (!["FACILITY", "FLOOR", "LINE"].includes(entityType)) continue;
      const r: PlanRow = {
        entityType,
        facilityId: selectedPlan.facilityId,
        facilityName: String(c[2] || "").trim(),
        floorId: String(c[3] || "").trim(),
        floorName: String(c[4] || "").trim(),
        lineId: String(c[5] || "").trim(),
        lineName: String(c[6] || "").trim(),
        isActive: String(c[7] || "true").trim().toLowerCase() !== "false",
        sortOrder: Number(c[8] || 0),
        remark: String(c[9] || "").trim(),
      };
      r.facilityId = String(c[1] || selectedPlan.facilityId).trim() || selectedPlan.facilityId;
      map.set(rowKey(r), r);
    }
    updatePlans(
      plans.map((x) =>
        x.planId === selectedPlan.planId
          ? { ...x, rows: Array.from(map.values()), updatedAt: new Date().toISOString().replace(".000Z", "Z") }
          : x,
      ),
    );
    setCsvModalOpen(false);
    setCsvError("");
    setCsvText("");
  };

  return (
    <div className="hierPage">
      <div className="hierHeader">
        <h1 className="hierTitle">【計画】工場マスタ管理</h1>
        <p className="hierSub">工場ごとに最大2件まで計画を作成できます。期限到来で自動反映される想定です。</p>
      </div>

      <section className="hierTreeCard">
        <div className="hierPanelHead">
          <h2 className="hierPanelTitle">計画管理</h2>
          <div className="hierPanelActions">
            <button className="hierBtn" type="button" onClick={() => setTreeCollapsed((v) => !v)}>
              {treeCollapsed ? "ツリーを開く" : "ツリーをたたむ"}
            </button>
          </div>
        </div>

        <div className="hierFilterRow">
          <label className="hierModalRow">
            <span className="hierModalLabelText">工場フィルタ</span>
            <select
              className="hierInput"
              value={facilityFilter}
              onChange={(e) => {
                const f = e.target.value;
                setFacilityFilter(f);
                setSelectedPlanId(plans.find((x) => x.facilityId === f)?.planId || "");
              }}
            >
              <option value="">すべて</option>
              {facilities.map((f) => (
                <option key={f.facilityId} value={f.facilityId}>
                  {f.facilityName} ({f.facilityId})
                </option>
              ))}
            </select>
          </label>
          <label className="hierModalRow">
            <span className="hierModalLabelText">計画選択</span>
            <select className="hierInput" value={selectedPlanId} onChange={(e) => setSelectedPlanId(e.target.value)}>
              <option value="">選択してください</option>
              {filteredPlans.map((p) => (
                <option key={p.planId} value={p.planId}>
                  {p.planName} ({textJst(p.effectiveStart)} - {textJst(p.effectiveEnd)})
                </option>
              ))}
            </select>
          </label>
          <div className="hierPanelActions">
            <button className="hierBtn" type="button" onClick={openCreatePlan}>計画作成</button>
            <button className="hierBtn hierBtnDanger" type="button" onClick={deletePlan} disabled={!selectedPlan}>計画削除</button>
          </div>
        </div>

        <div className="hierGanttWrap">
          <div className="hierGanttHead">
            <h3 className="hierDetailTitle">設定値有効期限</h3>
            <div className="hierGanttMove">
              <input
                type="date"
                className="hierInput"
                value={focusDate}
                onChange={(e) => {
                  setFocusDate(e.target.value);
                  setMonthOffset(0);
                }}
                style={{ width: 160 }}
              />
              <button
                type="button"
                className="hierMiniBtn"
                disabled={clampedOffset <= 0}
                onClick={() => setMonthOffset((v) => Math.max(0, v - 1))}
              >
                ◀
              </button>
              <button
                type="button"
                className="hierMiniBtn"
                disabled={clampedOffset + visibleMonthCount >= monthCells.length}
                onClick={() => setMonthOffset((v) => Math.min(Math.max(0, monthCells.length - visibleMonthCount), v + 1))}
              >
                ▶
              </button>
            </div>
          </div>
          {timelineRange && visibleMonthCells.length > 0 && visibleRange ? (
            <div className="hierGanttBody">
              <div className="hierGanttAxisRow">
                <div className="hierGanttAxisSpacer" />
                <div className="hierGanttAxisStack">
                  <div className="hierGanttAxisYear" style={{ gridTemplateColumns: `repeat(${visibleMonthCells.length}, minmax(0, 1fr))` }}>
                    {visibleYearGroups.map((g) => (
                      <div key={`y-${g.year}`} className="hierGanttAxisYearCell" style={{ gridColumn: `span ${g.span}` }}>
                        {g.year}年
                      </div>
                    ))}
                  </div>
                  <div className="hierGanttAxisMonth" style={{ gridTemplateColumns: `repeat(${visibleMonthCells.length}, minmax(0, 1fr))` }}>
                    {visibleMonthCells.map((c, i) => (
                      <div key={`m-${c.year}-${c.month}-${i}`} className="hierGanttAxisMonthCell">
                        {c.month}月
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              {planTimelineRows.map((row, idx) => {
                const s = row.start.getTime();
                const e = row.end.getTime();
                const inRange = !(e <= visibleRange.min || s >= visibleRange.max);
                const drawStart = inRange ? Math.max(s, visibleRange.min) : 0;
                const drawEnd = inRange ? Math.min(e, visibleRange.max) : 0;
                const left = inRange ? ((drawStart - visibleRange.min) / visibleRange.span) * 100 : 0;
                const width = inRange ? Math.max(2, ((drawEnd - drawStart) / visibleRange.span) * 100) : 0;
                const rowPeriodTitle = `${row.label}: ${textJst(row.start.toISOString())} - ${textJst(row.end.toISOString())}`;
                return (
                  <div key={`${row.label}-${idx}`} className="hierGanttRow" title={rowPeriodTitle}>
                    <div className="hierGanttLabel">{row.label}</div>
                    <div
                      className="hierGanttLane"
                      title={rowPeriodTitle}
                      style={{
                        background: `repeating-linear-gradient(
                          to right,
                          #e8eefc 0,
                          #e8eefc calc(100% / ${visibleMonthCells.length} - 1px),
                          #dbe6fb calc(100% / ${visibleMonthCells.length} - 1px),
                          #dbe6fb calc(100% / ${visibleMonthCells.length})
                        )`,
                      }}
                    >
                      {focusMarkerLeft >= 0 ? (
                        <span className="hierGanttFocus" style={{ left: `${focusMarkerLeft}%` }} />
                      ) : null}
                      {inRange ? (
                        <div
                          className={`hierGanttBar ${row.kind === "current" ? "is-current" : "is-plan"}`}
                          style={{ left: `${left}%`, width: `${width}%` }}
                          title={rowPeriodTitle}
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="hierSub">対象工場のタイムラインがありません。</div>
          )}
        </div>

        <div className={`hierLayout ${treeCollapsed ? "is-tree-collapsed" : ""}`} style={{ marginTop: 12 }}>
          <div className="hierTreeList">
            <div className="hierSearchWrap">
              <label className="hierSearchLabel">
                <span className="hierSearchLabelText">ツリー内絞り込み</span>
                <input
                  className="hierInput"
                  value={treeFilter}
                  onChange={(e) => setTreeFilter(e.target.value)}
                  placeholder="工場 / フロア / ライン を絞り込み"
                />
              </label>
            </div>
            <div className={`hierNode hierNodeFacility ${scopeAll ? "is-selected" : ""}`}>
              <button type="button" className="hierExpandBtn">•</button>
              <button className="hierNodeMain" type="button" onClick={() => setScopeAll(true)}>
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
            {filteredTreeFacilities.map((f) => (
              <div key={f.id} className="hierNodeGroup">
                <div className={`hierNode hierNodeFacility ${!scopeAll && facilityFilter === f.id ? "is-selected" : ""}`}>
                  <button className={`hierExpandBtn ${expandedFacilities.includes(f.id) ? "is-open" : ""}`} type="button" onClick={() => setExpandedFacilities((prev) => (prev.includes(f.id) ? prev.filter((x) => x !== f.id) : [...prev, f.id]))}>▸</button>
                  <button className="hierNodeMain" type="button" onClick={() => { setScopeAll(false); setFacilityFilter(f.id); }}>
                    <span className="hierNodeLabel">{f.name}</span>
                  </button>
                </div>
                <div className={`hierCollapse ${expandedFacilities.includes(f.id) ? "is-open" : ""}`}>
                  <div className="hierNodeChildren">
                    {Array.from(f.floors.values()).map((fl) => (
                      <div className="hierNodeGroup" key={`${f.id}-${fl.id}`}>
                        <div className="hierNode hierNodeFloor">
                          <button className={`hierExpandBtn ${expandedFloors.includes(floorKey(f.id, fl.id)) ? "is-open" : ""}`} type="button" onClick={() => setExpandedFloors((prev) => (prev.includes(floorKey(f.id, fl.id)) ? prev.filter((x) => x !== floorKey(f.id, fl.id)) : [...prev, floorKey(f.id, fl.id)]))}>▸</button>
                          <button className="hierNodeMain" type="button">
                            <span className="hierNodeLabel">{fl.name}</span>
                          </button>
                        </div>
                        <div className={`hierCollapse ${expandedFloors.includes(floorKey(f.id, fl.id)) ? "is-open" : ""}`}>
                          <div className="hierNodeChildren">
                            {fl.lines.map((ln) => (
                              <div className="hierNode hierNodeLine" key={`${f.id}-${fl.id}-${ln.id}`}>
                                <span className="hierLeafDot" />
                                <button className="hierNodeMain" type="button">
                                  <span className="hierNodeLabel">{ln.name}</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <aside className="hierDetailPane">
            <div className="hierDetailCard">
              <div className="hierMasterHead">
                <h3 className="hierDetailTitle">計画マスター一覧</h3>
                <span className="hierMasterScope">{selectedPlan ? selectedPlan.planName : "未選択"}</span>
              </div>
              <div className="hierMasterActions">
                <button className="hierBtn hierBtnPrimary" type="button" onClick={() => {
                  if (!selectedPlan) return;
                  setRowDraft({
                    entityType: "FACILITY",
                    facilityId: selectedPlan.facilityId,
                    facilityName: "",
                    floorId: "",
                    floorName: "",
                    lineId: "",
                    lineName: "",
                    isActive: true,
                    sortOrder: 0,
                    remark: "",
                  });
                  setRowModalOpen(true);
                }} disabled={!selectedPlan}>登録</button>
                <button className="hierBtn hierBtnDanger" type="button" onClick={deleteRows} disabled={checkedKeys.length === 0}>一括削除</button>
                <button className="hierBtn hierBtnPrimary" type="button" onClick={() => setCsvModalOpen(true)} disabled={!selectedPlan}>CSV一括登録</button>
              </div>
              <div className="hierFilterRow">
                <label className="hierModalRow">
                  <span className="hierModalLabelText">表示絞り込み</span>
                  <input
                    className="hierInput"
                    value={tableQuery}
                    onChange={(e) => setTableQuery(e.target.value)}
                    placeholder="名称 / ID / メモ を絞り込み"
                  />
                </label>
                <label className="hierModalRow">
                  <span className="hierModalLabelText">種別</span>
                  <select className="hierInput" value={tableType} onChange={(e) => setTableType(e.target.value as any)}>
                    <option value="all">すべて</option>
                    <option value="FACILITY">工場</option>
                    <option value="FLOOR">フロア</option>
                    <option value="LINE">ライン</option>
                  </select>
                </label>
                <div />
                <div className="hierModalActions">
                  <button
                    className="hierBtn"
                    type="button"
                    onClick={() => {
                      setTableQuery("");
                      setTableType("all");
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
                      <th />
                      <th>種別</th>
                      <th>名称</th>
                      <th>ID</th>
                      <th>所属</th>
                      <th>状態</th>
                      <th>メモ</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map((r) => {
                      const k = rowKey(r);
                      const name = r.entityType === "FACILITY" ? r.facilityName : r.entityType === "FLOOR" ? r.floorName : r.lineName;
                      const id = r.entityType === "FACILITY" ? r.facilityId : r.entityType === "FLOOR" ? r.floorId : r.lineId;
                      const belongs = r.entityType === "FACILITY" ? "-" : r.entityType === "FLOOR" ? r.facilityId : `${r.facilityId} / ${r.floorId}`;
                      return (
                        <tr key={k}>
                          <td>
                            <input type="checkbox" checked={checkedKeys.includes(k)} onChange={() => setCheckedKeys((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]))} />
                          </td>
                          <td>{r.entityType === "FACILITY" ? "工場" : r.entityType === "FLOOR" ? "フロア" : "ライン"}</td>
                          <td>{name || "-"}</td>
                          <td>{id || "-"}</td>
                          <td>{belongs}</td>
                          <td>{r.isActive ? "稼働" : "停止"}</td>
                          <td>{r.remark || "-"}</td>
                          <td>
                            <div className="hierRowActions">
                              <button className="hierBtn" type="button" onClick={() => openEditRow(r)}>編集</button>
                              <button className="hierBtn hierBtnDanger" type="button" onClick={() => deleteSingleRow(r)}>削除</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {tableRows.length === 0 ? (
                      <tr><td colSpan={8} className="hierEmptyCell">表示対象がありません</td></tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </aside>
        </div>
      </section>

      <Modal open={planForm.open} title="計画作成" onClose={() => setPlanForm((p) => ({ ...p, open: false, error: "" }))}>
        <div className="hierModalBody">
          <label className="hierModalRow">
            <span className="hierModalLabelText">工場</span>
            <select className="hierInput" value={planForm.facilityId} onChange={(e) => setPlanForm((p) => ({ ...p, facilityId: e.target.value, error: "" }))}>
              <option value="">選択してください</option>
              {facilities.map((f) => (
                <option key={f.facilityId} value={f.facilityId}>{f.facilityName} ({f.facilityId})</option>
              ))}
            </select>
          </label>
          <label className="hierModalRow"><span className="hierModalLabelText">計画名</span><input className="hierInput" value={planForm.planName} onChange={(e) => setPlanForm((p) => ({ ...p, planName: e.target.value, error: "" }))} /></label>
          <label className="hierModalRow"><span className="hierModalLabelText">開始日</span><input className="hierInput" type="datetime-local" value={planForm.startLocal} onChange={(e) => setPlanForm((p) => ({ ...p, startLocal: e.target.value, error: "" }))} /></label>
          <label className="hierModalRow"><span className="hierModalLabelText">終了日</span><input className="hierInput" type="datetime-local" value={planForm.endLocal} onChange={(e) => setPlanForm((p) => ({ ...p, endLocal: e.target.value, error: "" }))} /></label>
          <label className="hierModalRow"><span className="hierModalLabelText"><input type="checkbox" checked={planForm.copyFromCurrent} onChange={(e) => setPlanForm((p) => ({ ...p, copyFromCurrent: e.target.checked }))} /> 稼働中データをコピーして開始</span></label>
          {planForm.error ? <div className="hierErrorText">{planForm.error}</div> : null}
          <div className="hierModalActions">
            <button className="hierBtn" type="button" onClick={() => setPlanForm((p) => ({ ...p, open: false, error: "" }))}>キャンセル</button>
            <button className="hierBtn hierBtnPrimary" type="button" onClick={createPlan}>作成</button>
          </div>
        </div>
      </Modal>

      <Modal open={rowModalOpen} title="計画行追加" onClose={() => setRowModalOpen(false)}>
        <div className="hierModalBody">
          <label className="hierModalRow"><span className="hierModalLabelText">種別</span><select className="hierInput" value={rowDraft.entityType} onChange={(e) => setRowDraft((p) => ({ ...p, entityType: e.target.value as EntityType }))}><option value="FACILITY">工場</option><option value="FLOOR">フロア</option><option value="LINE">ライン</option></select></label>
          <label className="hierModalRow"><span className="hierModalLabelText">facilityName</span><input className="hierInput" value={rowDraft.facilityName} onChange={(e) => setRowDraft((p) => ({ ...p, facilityName: e.target.value }))} /></label>
          {rowDraft.entityType !== "FACILITY" ? (
            <>
              <label className="hierModalRow"><span className="hierModalLabelText">floorId</span><input className="hierInput" value={rowDraft.floorId} onChange={(e) => setRowDraft((p) => ({ ...p, floorId: e.target.value }))} /></label>
              <label className="hierModalRow"><span className="hierModalLabelText">floorName</span><input className="hierInput" value={rowDraft.floorName} onChange={(e) => setRowDraft((p) => ({ ...p, floorName: e.target.value }))} /></label>
            </>
          ) : null}
          {rowDraft.entityType === "LINE" ? (
            <>
              <label className="hierModalRow"><span className="hierModalLabelText">lineId</span><input className="hierInput" value={rowDraft.lineId} onChange={(e) => setRowDraft((p) => ({ ...p, lineId: e.target.value }))} /></label>
              <label className="hierModalRow"><span className="hierModalLabelText">lineName</span><input className="hierInput" value={rowDraft.lineName} onChange={(e) => setRowDraft((p) => ({ ...p, lineName: e.target.value }))} /></label>
            </>
          ) : null}
          <label className="hierModalRow"><span className="hierModalLabelText">状態</span><select className="hierInput" value={rowDraft.isActive ? "active" : "stopped"} onChange={(e) => setRowDraft((p) => ({ ...p, isActive: e.target.value === "active" }))}><option value="active">稼働</option><option value="stopped">停止</option></select></label>
          <label className="hierModalRow"><span className="hierModalLabelText">sortOrder</span><input className="hierInput" value={String(rowDraft.sortOrder)} onChange={(e) => setRowDraft((p) => ({ ...p, sortOrder: Number(e.target.value || 0) }))} /></label>
          <label className="hierModalRow"><span className="hierModalLabelText">備考</span><input className="hierInput" value={rowDraft.remark} onChange={(e) => setRowDraft((p) => ({ ...p, remark: e.target.value }))} /></label>
          <div className="hierModalActions">
            <button className="hierBtn" type="button" onClick={() => setRowModalOpen(false)}>キャンセル</button>
            <button className="hierBtn hierBtnPrimary" type="button" onClick={saveRow}>保存</button>
          </div>
        </div>
      </Modal>

      <Modal open={csvModalOpen} title="CSV一括登録（計画）" onClose={() => setCsvModalOpen(false)}>
        <div className="hierModalBody">
          <div className="hierCsvHelp">ヘッダー: <code>{CSV_HEADER}</code></div>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const text = await readFileText(file);
                setCsvText(text);
                setCsvError("");
              } catch {
                setCsvError("CSVファイルの読み込みに失敗しました。");
              }
            }}
          />
          <textarea className="hierCsvText" value={csvText} onChange={(e) => { setCsvText(e.target.value); setCsvError(""); }} />
          {csvError ? <div className="hierErrorText">{csvError}</div> : null}
          <div className="hierModalActions">
            <button className="hierBtn" type="button" onClick={() => setCsvModalOpen(false)}>キャンセル</button>
            <button className="hierBtn hierBtnPrimary" type="button" onClick={applyCsv}>適用</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
