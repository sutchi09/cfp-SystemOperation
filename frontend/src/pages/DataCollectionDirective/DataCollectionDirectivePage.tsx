import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import "./data-collection-directive.css";
import {
  FACILITY_DATA,
  addDirectiveRequest,
  getDirectiveRequest,
  makeRequestId,
  type Circuit,
  type DirectiveTarget,
  updateDirectiveRequest,
} from "./store";

type CellState = "done" | "empty" | "target" | "future";
type DragMode = "paint" | "erase";

const QUICK_PRESETS = [
  { id: "prev-am", label: "前日 09:00-12:00", start: "09:00", end: "12:00" },
  { id: "prev-pm", label: "前日 13:00-17:00", start: "13:00", end: "17:00" },
  { id: "today-am", label: "当日 00:00-09:00", start: "00:00", end: "09:00" },
  { id: "prev-full", label: "前日フル", start: "00:00", end: "23:00" },
] as const;

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function makeTimelineDays(): Date[] {
  const now = new Date();
  const items: Date[] = [];
  for (let i = 7; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    items.push(d);
  }
  const next = new Date(now);
  next.setDate(now.getDate() + 1);
  items.push(next);
  return items;
}

function hourInt(v: string): number {
  const h = Number((v || "00:00").split(":")[0]);
  if (Number.isNaN(h)) return 0;
  return Math.max(0, Math.min(23, h));
}

function cellKey(sensorId: string, circuit: Circuit, dayKey: string, hour: number): string {
  return `${sensorId}|${circuit}|${dayKey}|${hour}`;
}

function defaultBaseState(day: Date, hour: number): CellState {
  const dayOnly = new Date(day);
  dayOnly.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);

  // 設定画面では「今日」と「翌日」は全時間帯を選択可能にする。
  if (dayOnly > tomorrow) return "future";
  if (dayOnly >= today) return "empty";
  return hour % 7 === 0 ? "done" : "empty";
}

function rangeDate(d: Date, from: Date, to: Date): boolean {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const f = new Date(from);
  f.setHours(0, 0, 0, 0);
  const t = new Date(to);
  t.setHours(0, 0, 0, 0);
  return x >= f && x <= t;
}

export default function DataCollectionDirectivePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const facilityIds = useMemo(() => Object.keys(FACILITY_DATA), []);
  const days = useMemo(() => makeTimelineDays(), []);
  const editRequestId = searchParams.get("editRequestId") || "";

  const [facilityId, setFacilityId] = useState(facilityIds[0] ?? "");
  const [lineId, setLineId] = useState<string>("all");
  const [sensorFilter, setSensorFilter] = useState("");
  const [selectedSensors, setSelectedSensors] = useState<string[]>([]);
  const [circuits, setCircuits] = useState<Circuit[]>(["A", "B"]);
  const [hourRangeStart, setHourRangeStart] = useState(8);
  const [hourRangeEnd, setHourRangeEnd] = useState(18);
  const [activePreset, setActivePreset] = useState("");
  const [targets, setTargets] = useState<Record<string, CellState>>({});
  const [selectorCollapsed, setSelectorCollapsed] = useState(false);
  const calendarScrollRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<{ active: boolean; mode: DragMode }>({
    active: false,
    mode: "paint",
  });
  const todayKey = useMemo(() => ymd(new Date()), []);

  const facility = FACILITY_DATA[facilityId];

  useEffect(() => {
    const onUp = () => setDragState((p) => ({ ...p, active: false }));
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, []);

  const visibleSensors = useMemo(() => {
    const q = sensorFilter.trim().toLowerCase();
    return facility.sensors.filter((s) => {
      if (lineId !== "all" && s.lineId !== lineId) return false;
      if (!q) return true;
      return `${s.sensorId} ${s.equipmentName} ${s.lineName}`.toLowerCase().includes(q);
    });
  }, [facility, lineId, sensorFilter]);

  const selectedSensorMasters = useMemo(() => {
    const set = new Set(selectedSensors);
    return visibleSensors.filter((s) => set.has(s.sensorId));
  }, [selectedSensors, visibleSensors]);
  const selectedSensorCircuitRows = useMemo(
    () =>
      selectedSensorMasters.flatMap((s) =>
        circuits.map((c) => ({
          sensor: s,
          circuit: c,
          key: `${s.sensorId}|${c}`,
        })),
      ),
    [selectedSensorMasters, circuits],
  );

  const selectedAllVisible = visibleSensors.length > 0 && visibleSensors.every((s) => selectedSensors.includes(s.sensorId));
  const selectedSensorCount = selectedSensorMasters.length;
  const targetSlots = Object.values(targets).filter((x) => x === "target").length;

  const visibleHours = useMemo(() => {
    const from = Math.min(hourRangeStart, hourRangeEnd);
    const to = Math.max(hourRangeStart, hourRangeEnd);
    return Array.from({ length: to - from + 1 }).map((_, i) => from + i);
  }, [hourRangeStart, hourRangeEnd]);

  useEffect(() => {
    const wrap = calendarScrollRef.current;
    if (!wrap) return;
    const todayHead = wrap.querySelector<HTMLTableCellElement>('th[data-day-is-today="1"]');
    if (!todayHead) return;
    const leftHead = wrap.querySelector<HTMLTableCellElement>("th.leftHead");
    const stickyWidth = leftHead?.offsetWidth ?? 280;
    // sticky left column width を加味して、今日列が見える位置へ寄せる
    const leftOffset = Math.max(0, todayHead.offsetLeft - stickyWidth - 12);
    wrap.scrollLeft = leftOffset;
  }, [visibleHours.length, selectorCollapsed, todayKey, selectedSensorCircuitRows.length]);

  const toggleSensor = (sensorId: string, checked: boolean) => {
    setSelectedSensors((prev) => {
      if (checked) return Array.from(new Set([...prev, sensorId]));
      return prev.filter((x) => x !== sensorId);
    });
  };

  const selectAllVisibleSensors = (checked: boolean) => {
    if (!checked) {
      setSelectedSensors((prev) => prev.filter((x) => !visibleSensors.some((s) => s.sensorId === x)));
      return;
    }
    setSelectedSensors((prev) => Array.from(new Set([...prev, ...visibleSensors.map((s) => s.sensorId)])));
  };

  const toggleCircuit = (c: Circuit) => {
    setCircuits((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  };

  const presetRange = (id: string) => {
    const now = new Date();
    const prev = new Date(now);
    prev.setDate(now.getDate() - 1);
    const prevYmd = ymd(prev);
    const todayYmd = ymd(now);
    if (id === "prev-full") return { dateFrom: prevYmd, dateTo: prevYmd, timeFrom: "00:00", timeTo: "23:00" };
    if (id === "today-am") return { dateFrom: todayYmd, dateTo: todayYmd, timeFrom: "00:00", timeTo: "09:00" };
    const p = QUICK_PRESETS.find((x) => x.id === id) ?? QUICK_PRESETS[1];
    return { dateFrom: prevYmd, dateTo: prevYmd, timeFrom: p.start, timeTo: p.end };
  };

  const applyPreviewTargets = (dateFrom: string, dateTo: string, timeFrom: string, timeTo: string) => {
    if (selectedSensors.length === 0) {
      window.alert("対象センサーを選択してください。");
      return;
    }

    const fromH = hourInt(timeFrom);
    const toH = hourInt(timeTo);
    const sDate = new Date(`${dateFrom}T00:00:00`);
    const eDate = new Date(`${dateTo}T00:00:00`);

    const next: Record<string, CellState> = {};
    for (const s of selectedSensors) {
      for (const c of circuits) {
      for (const d of days) {
        const dayKey = ymd(d);
        for (let h = 0; h < 24; h += 1) {
          const key = cellKey(s, c, dayKey, h);
          const base = defaultBaseState(d, h);
          next[key] = base;
          if (base === "future") continue;
          const inDate = rangeDate(d, sDate, eDate);
          const inHour = h >= Math.min(fromH, toH) && h <= Math.max(fromH, toH);
          if (inDate && inHour) next[key] = "target";
        }
      }
      }
    }
    setTargets(next);
  };

  const applyPreset = (id: string) => {
    setActivePreset(id);
    const r = presetRange(id);
    applyPreviewTargets(r.dateFrom, r.dateTo, r.timeFrom, r.timeTo);
  };

  useEffect(() => {
    if (!editRequestId) return;
    const req = getDirectiveRequest(editRequestId);
    if (!req) return;
    setFacilityId(req.facilityId);
    setLineId(req.lineId);
    const sensorIds = Array.from(new Set(req.targets.map((t) => t.sensorId)));
    setSelectedSensors(sensorIds);
    const c = Array.from(new Set(req.targets.map((t) => t.circuit))) as Circuit[];
    setCircuits(c.length > 0 ? c : ["A", "B"]);
    const nextTargets: Record<string, CellState> = {};
    req.targets.forEach((t) => {
      const m = t.startAt.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):/);
      if (!m) return;
      const dayKey = m[1];
      const hour = Number(m[2]);
      if (Number.isNaN(hour)) return;
      nextTargets[cellKey(t.sensorId, t.circuit, dayKey, hour)] = "target";
    });
    setTargets(nextTargets);
    setActivePreset("");
  }, [editRequestId]);

  const applyCell = (sensorId: string, circuit: Circuit, day: Date, hour: number, mode: DragMode) => {
    const key = cellKey(sensorId, circuit, ymd(day), hour);
    setTargets((prev) => {
      const cur = prev[key] ?? defaultBaseState(day, hour);
      if (cur === "future" || cur === "done") return prev;
      const nextState: CellState = mode === "paint" ? "target" : "empty";
      if (cur === nextState) return prev;
      return { ...prev, [key]: nextState };
    });
  };

  const onCellMouseDown = (sensorId: string, circuit: Circuit, day: Date, hour: number) => {
    const key = cellKey(sensorId, circuit, ymd(day), hour);
    const cur = targets[key] ?? defaultBaseState(day, hour);
    if (cur === "future" || cur === "done") return;
    const mode: DragMode = cur === "target" ? "erase" : "paint";
    setDragState({ active: true, mode });
    applyCell(sensorId, circuit, day, hour, mode);
  };

  const onCellMouseEnter = (sensorId: string, circuit: Circuit, day: Date, hour: number) => {
    if (!dragState.active) return;
    applyCell(sensorId, circuit, day, hour, dragState.mode);
  };

  const collectTargets = (): DirectiveTarget[] => {
    const selected = new Set(selectedSensors);
    const sensorMap = new Map(facility.sensors.map((s) => [s.sensorId, s]));
    const rows: DirectiveTarget[] = [];

    for (const [key, state] of Object.entries(targets)) {
      if (state !== "target") continue;
      const [sensorId, circuitText, dayKey, hourText] = key.split("|");
      if (!selected.has(sensorId)) continue;
      const sensor = sensorMap.get(sensorId);
      if (!sensor) continue;
      if (!circuitText || !(["A", "B", "C", "D"] as const).includes(circuitText as Circuit)) continue;
      const h = Number(hourText);
      if (Number.isNaN(h)) continue;
      const startAt = `${dayKey}T${String(h).padStart(2, "0")}:00:00+09:00`;
      const endAt = `${dayKey}T${String((h + 1) % 24).padStart(2, "0")}:00:00+09:00`;
      rows.push({
        sensorId,
        equipmentId: sensor.equipmentId,
        lineId: sensor.lineId,
        circuit: circuitText as Circuit,
        startAt,
        endAt,
      });
    }
    return rows;
  };

  const registerDirective = () => {
    const rows = collectTargets();
    if (!facilityId || rows.length === 0) {
      window.alert("登録対象がありません。先にプレビューで対象を指定してください。");
      return;
    }

    const selectedSensorSet = new Set(rows.map((r) => r.sensorId));
    const circuitSet = new Set(rows.map((r) => r.circuit));
    const daySet = new Set(
      rows
        .map((r) => (r.startAt.match(/^(\d{4}-\d{2}-\d{2})T/)?.[1] ?? ""))
        .filter((x) => x),
    );
    const confirmText = [
      editRequestId ? "この内容で更新しますか？" : "この内容で登録しますか？",
      `対象センサー: ${selectedSensorSet.size}台`,
      `対象回路: ${Array.from(circuitSet).sort().join(", ") || "-"}`,
      `取得日: ${Array.from(daySet).sort().join(", ") || "-"}`,
      `対象件数: ${rows.length}件`,
    ].join("\n");
    if (!window.confirm(confirmText)) return;

    const reqId = makeRequestId();
    const nowIso = new Date().toISOString();
    const lineName =
      lineId === "all"
        ? "全ライン"
        : facility.lines.find((x) => x.lineId === lineId)?.lineName || lineId;

    if (editRequestId) {
      updateDirectiveRequest(editRequestId, (old) => ({
        ...old,
        facilityId,
        facilityName: facility.facilityName,
        lineId,
        lineName,
        registeredAt: nowIso,
        registeredBy: "web-user",
        payloadVersion: old.payloadVersion + 1,
        payloadS3Key: `collection-directives/${facilityId}/${old.requestId}/payload-v${old.payloadVersion + 1}.json`,
        targets: rows,
        status: "REGISTERED",
      }));
      window.alert(`収集対象を更新しました（モック）\nrequestId: ${editRequestId}\n対象: ${rows.length}件`);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("editRequestId");
      setSearchParams(nextParams, { replace: true });
      return;
    }

    addDirectiveRequest({
      requestId: reqId,
      facilityId,
      facilityName: facility.facilityName,
      lineId,
      lineName,
      registeredAt: nowIso,
      registeredBy: "web-user",
      payloadVersion: 1,
      payloadS3Key: `collection-directives/${facilityId}/${reqId}/payload-v1.json`,
      targets: rows,
      status: "REGISTERED",
      fetchLogs: [],
      completionLogs: [],
    });

    window.alert(`収集対象を登録しました（モック）\nrequestId: ${reqId}\n対象: ${rows.length}件`);
  };

  return (
    <div className="dcdPage">
      <h1 className="dcdTitle">センサーデータ収集指示（設定）</h1>
      <p className="dcdSub">対象センサー・回路・時間帯を指定し、収集対象を登録します。</p>

      <div className="dcdTopActions">
        <button className="dcdBtn" type="button" onClick={() => setSelectorCollapsed((x) => !x)}>
          {selectorCollapsed ? "取得対象選択を開く" : "取得対象選択を閉じる"}
        </button>
      </div>

      <div className={`dcdLayout ${selectorCollapsed ? "is-selector-collapsed" : ""}`}>
        {!selectorCollapsed ? (
          <section className="dcdCard">
            <div className="dcdCardHead">
              <h2>取得対象選択</h2>
              <p>工場/ライン/センサー/回路をまとめて選択します。</p>
            </div>

            <div className="dcdBody">
              <div className="dcdGrid2">
                <label className="dcdField">
                  <span>工場</span>
                  <select
                    value={facilityId}
                    onChange={(e) => {
                      setFacilityId(e.target.value);
                      setLineId("all");
                      setSelectedSensors([]);
                      setTargets({});
                    }}
                  >
                    {facilityIds.map((id) => (
                      <option key={id} value={id}>{FACILITY_DATA[id].facilityName} ({id})</option>
                    ))}
                  </select>
                </label>
                <label className="dcdField">
                  <span>ライン</span>
                  <select value={lineId} onChange={(e) => { setLineId(e.target.value); setSelectedSensors([]); setTargets({}); }}>
                    <option value="all">すべて</option>
                    {facility.lines.map((l) => (
                      <option key={l.lineId} value={l.lineId}>{l.lineName}</option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="dcdField">
                <span>センサー絞り込み</span>
                <input value={sensorFilter} onChange={(e) => setSensorFilter(e.target.value)} placeholder="センサーID / 設備名" />
              </label>

              <div className="dcdActions dcdActionsCompact">
                <button className="dcdBtn" type="button" onClick={() => selectAllVisibleSensors(true)}>対象センサー一括選択</button>
                <button className="dcdBtn" type="button" onClick={() => selectAllVisibleSensors(false)}>対象センサー一括解除</button>
              </div>

              <div className="dcdSensorTable">
                <div className="dcdSensorRow dcdSensorHead">
                  <div>
                    <input type="checkbox" checked={selectedAllVisible} onChange={(e) => selectAllVisibleSensors(e.target.checked)} />
                  </div>
                  <div>センサー</div>
                  <div>設備</div>
                  <div>ライン</div>
                </div>
                {visibleSensors.map((s) => (
                  <label className="dcdSensorRow" key={s.sensorId}>
                    <input
                      type="checkbox"
                      checked={selectedSensors.includes(s.sensorId)}
                      onChange={(e) => toggleSensor(s.sensorId, e.target.checked)}
                    />
                    <div>{s.sensorId}</div>
                    <div>{s.equipmentName}</div>
                    <div>{s.lineName}</div>
                  </label>
                ))}
              </div>

              <div className="dcdCircuits">
                <span>対象回路</span>
                <div className="dcdChipRow">
                  {(["A", "B", "C", "D"] as Circuit[]).map((c) => (
                    <button key={c} type="button" className={`dcdChip ${circuits.includes(c) ? "is-active" : ""}`} onClick={() => toggleCircuit(c)}>
                      {c}回路
                    </button>
                  ))}
                </div>
              </div>

            </div>
          </section>
        ) : null}

        <section className="dcdCard dcdCalendarCard">
          <div className="dcdCardHead">
            <h2>カレンダープレビュー</h2>
            <p>ドラッグでまとめて選択/解除できます（done/futureは変更不可）。</p>
            <div className="dcdActions dcdCalendarHeadActions">
              <button
                className="dcdBtn"
                type="button"
                onClick={() => {
                  setTargets({});
                  setActivePreset("");
                }}
              >
                クリア
              </button>
              <button className="dcdBtn dcdBtnPrimary" type="button" onClick={registerDirective}>
                {editRequestId ? "この内容で収集対象を更新" : "この内容で収集対象を登録"}
              </button>
            </div>
          </div>

          <div className="dcdBody">
            <div className="dcdQuick">
              {QUICK_PRESETS.map((p) => (
                <button key={p.id} type="button" className={`dcdChip ${activePreset === p.id ? "is-active" : ""}`} onClick={() => applyPreset(p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
            <div className="dcdLegend">
              <span><i className="lg lg-done" />収集済み</span>
              <span><i className="lg lg-empty" />未収集</span>
              <span><i className="lg lg-target" />今回の収集対象</span>
              <span><i className="lg lg-future" />未来時間</span>
              <span className="dcdLegendMeta">対象センサー: {selectedSensorCount}台</span>
              <span className="dcdLegendMeta">指定スロット: {targetSlots}枠</span>
            </div>

            <div className="dcdHourRange">
              <label className="dcdField">
                <span>カレンダー表示開始時刻</span>
                <select value={hourRangeStart} onChange={(e) => setHourRangeStart(Number(e.target.value))}>
                  {Array.from({ length: 24 }).map((_, h) => <option key={h} value={h}>{h}:00</option>)}
                </select>
              </label>
              <label className="dcdField">
                <span>カレンダー表示終了時刻</span>
                <select value={hourRangeEnd} onChange={(e) => setHourRangeEnd(Number(e.target.value))}>
                  {Array.from({ length: 24 }).map((_, h) => <option key={h} value={h}>{h}:00</option>)}
                </select>
              </label>
            </div>

            <div className="dcdCalendarScroll" ref={calendarScrollRef}>
              <table className="dcdCalendar">
                <thead>
                  <tr>
                    <th rowSpan={2} className="leftHead">センサー</th>
                    {days.map((d) => (
                      <th
                        key={ymd(d)}
                        colSpan={visibleHours.length}
                        className="dayHead"
                        data-day-is-today={ymd(d) === todayKey ? "1" : "0"}
                      >
                        {d.getMonth() + 1}/{d.getDate()}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {days.map((d) =>
                      visibleHours.map((h) => (
                        <th key={`${ymd(d)}-${h}`} className="hourHead">{h}</th>
                      )),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {selectedSensorCircuitRows.map((row) => (
                    <tr key={row.key}>
                      <td className="sensorCol">
                        <strong>{row.sensor.equipmentName}</strong>
                        <small>{row.sensor.lineName} / {row.sensor.sensorId} / {row.circuit}回路</small>
                      </td>
                      {days.map((d) =>
                        visibleHours.map((h) => {
                          const key = cellKey(row.sensor.sensorId, row.circuit, ymd(d), h);
                          const state = targets[key] || defaultBaseState(d, h);
                          return (
                            <td key={key} className="cellCol">
                              <button
                                type="button"
                                className={`cellDot ${state}`}
                                onMouseDown={() => onCellMouseDown(row.sensor.sensorId, row.circuit, d, h)}
                                onMouseEnter={() => onCellMouseEnter(row.sensor.sensorId, row.circuit, d, h)}
                                title={`${row.sensor.sensorId} ${row.circuit}回路 ${ymd(d)} ${String(h).padStart(2, "0")}:00`}
                              >
                                {state === "done" ? "●" : state === "target" ? "■" : ""}
                              </button>
                            </td>
                          );
                        }),
                      )}
                    </tr>
                  ))}
                  {selectedSensorCircuitRows.length === 0 ? (
                    <tr>
                      <td className="emptyRow" colSpan={1 + days.length * visibleHours.length}>左の一覧から対象センサーを選択すると表示されます。</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
