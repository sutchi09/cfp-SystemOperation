import { useEffect, useMemo, useState } from "react";
import Modal from "../../components/ui/Modal";
import {
  deletePlanSensorSettings,
  listFacilitiesFromCurrentMaster,
  listFloorsByFacility,
  listLinesByFacilityFloor,
  listPlanSensorSettings,
  listPlansByFacility,
  type SensorPlanSetting,
  upsertPlanSensorSetting,
} from "./localSensorMockApi";
import "./sensor-manager.css";

type Channel = "A" | "B" | "C" | "D";
type MeasurementMode = "SIMPLE" | "DETAIL";
type Frequency = "50Hz" | "60Hz";
type CircuitTarget = "THREE_PHASE_3WIRE" | "SINGLE_PHASE_3WIRE" | "SINGLE_PHASE_2WIRE";
type Phase = "RS_200V" | "RS_100V" | "RN_100V" | "LN_200V" | "LN_100V";
type CT = "NONE" | "50A" | "100A" | "200A" | "400A" | "600A";

type Circuit = {
  target: CircuitTarget;
  phaseEnabled: boolean;
  powerPhase: Phase;
  powerFactor: number;
  ct: CT;
  installationName: string;
};

type GroupedRow = {
  key: string;
  ids: string[];
  facilityId: string;
  floorId: string;
  lineId: string;
  sensorId: string;
  sensorModel: string;
  measurementMode: MeasurementMode;
  frequency: Frequency;
  updatedAt: string;
  channels: Partial<Record<Channel, SensorPlanSetting>>;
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

const CSV_HEADER =
  "facilityId,floorId,lineId,sensorId,sensorModel,channel,installName,isActive,remark";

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

function circuitFromSetting(setting?: SensorPlanSetting, fallbackTarget: CircuitTarget = "THREE_PHASE_3WIRE"): Circuit {
  if (!setting) return makeDefaultCircuit(fallbackTarget);
  const target = (setting.powerTarget as CircuitTarget) || fallbackTarget;
  const powerPhase = (setting.powerPhase as Phase) || PHASE_OPTIONS[target][0];
  return {
    target,
    phaseEnabled: setting.phaseEnabled !== false,
    powerPhase,
    powerFactor: clampPF(Number(setting.powerFactor ?? 100)),
    ct: ((setting.ctConnection as CT) || "600A"),
    installationName: setting.installName || "",
  };
}

function toCsv(rows: SensorPlanSetting[]): string {
  const esc = (v: unknown) => {
    const s = String(v ?? "");
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [CSV_HEADER];
  for (const r of rows) {
    lines.push(
      [
        r.facilityId,
        r.floorId || "",
        r.lineId || "",
        r.sensorId,
        r.sensorModel,
        r.channel,
        r.installName,
        r.isActive,
        r.remark || "",
      ]
        .map(esc)
        .join(","),
    );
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

export default function SensorPlanManagementPage() {
  const [facilities] = useState(listFacilitiesFromCurrentMaster());
  const [facilityId, setFacilityId] = useState(facilities[0]?.facilityId || "");
  const [plans, setPlans] = useState(() => listPlansByFacility(facilityId));
  const [planId, setPlanId] = useState(plans[0]?.planId || "");

  const [rows, setRows] = useState<SensorPlanSetting[]>(listPlanSensorSettings());

  const [qFloorName, setQFloorName] = useState("");
  const [qLineName, setQLineName] = useState("");
  const [qSensorId, setQSensorId] = useState("");
  const [qInstallName, setQInstallName] = useState("");
  const [appliedFloorName, setAppliedFloorName] = useState("");
  const [appliedLineName, setAppliedLineName] = useState("");
  const [appliedSensorId, setAppliedSensorId] = useState("");
  const [appliedInstallName, setAppliedInstallName] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [csvError, setCsvError] = useState("");

  const [dFloorId, setDFloorId] = useState("");
  const [dLineId, setDLineId] = useState("");
  const [dSensorId, setDSensorId] = useState("");
  const [dSensorModel, setDSensorModel] = useState("EM-B01T");
  const [dMeasurementMode, setDMeasurementMode] = useState<MeasurementMode>("DETAIL");
  const [dFrequency, setDFrequency] = useState<Frequency>("50Hz");
  const [dRemark, setDRemark] = useState("");

  const [abTarget, setAbTarget] = useState<CircuitTarget>("THREE_PHASE_3WIRE");
  const [cdTarget, setCdTarget] = useState<CircuitTarget>("THREE_PHASE_3WIRE");
  const [a, setA] = useState<Circuit>(() => makeDefaultCircuit("THREE_PHASE_3WIRE"));
  const [b, setB] = useState<Circuit>(() => makeDefaultCircuit("THREE_PHASE_3WIRE"));
  const [c, setC] = useState<Circuit>(() => makeDefaultCircuit("THREE_PHASE_3WIRE"));
  const [d, setD] = useState<Circuit>(() => makeDefaultCircuit("THREE_PHASE_3WIRE"));
  const [abError, setAbError] = useState("");
  const [cdError, setCdError] = useState("");

  useEffect(() => {
    const nextPlans = listPlansByFacility(facilityId);
    setPlans(nextPlans);
    if (!nextPlans.find((p) => p.planId === planId)) {
      setPlanId(nextPlans[0]?.planId || "");
    }
  }, [facilityId, planId]);

  const selectedPlan = useMemo(() => plans.find((p) => p.planId === planId) || null, [plans, planId]);

  const floorMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of listFloorsByFacility(facilityId)) m.set(f.floorId, f.floorName);
    return m;
  }, [facilityId, rows.length]);

  const lineMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of listFloorsByFacility(facilityId)) {
      for (const l of listLinesByFacilityFloor(facilityId, f.floorId)) m.set(`${f.floorId}::${l.lineId}`, l.lineName);
    }
    return m;
  }, [facilityId, rows.length]);

  const groupedRows = useMemo<GroupedRow[]>(() => {
    const src = rows.filter((r) => r.facilityId === facilityId && r.planId === planId);
    const m = new Map<string, GroupedRow>();

    for (const r of src) {
      const key = `${r.facilityId}::${r.floorId || ""}::${r.lineId || ""}::${r.sensorModel}::${r.sensorId}`;
      const cur = m.get(key);
      if (!cur) {
        m.set(key, {
          key,
          ids: [r.id],
          facilityId: r.facilityId,
          floorId: r.floorId || "",
          lineId: r.lineId || "",
          sensorId: r.sensorId,
          sensorModel: r.sensorModel,
          measurementMode: (r.measurementMode as MeasurementMode) || "DETAIL",
          frequency: (r.frequency as Frequency) || "50Hz",
          updatedAt: r.updatedAt,
          channels: { [r.channel]: r },
        });
      } else {
        cur.ids.push(r.id);
        cur.channels[r.channel] = r;
        if (r.updatedAt > cur.updatedAt) cur.updatedAt = r.updatedAt;
      }
    }

    return Array.from(m.values()).sort((x, y) => x.key.localeCompare(y.key));
  }, [rows, facilityId, planId]);

  const visibleRows = useMemo(() => {
    const qa = appliedFloorName.trim().toLowerCase();
    const ql = appliedLineName.trim().toLowerCase();
    const qs = appliedSensorId.trim().toLowerCase();
    const qi = appliedInstallName.trim().toLowerCase();

    return groupedRows.filter((r) => {
      if (qa) {
        const floorName = `${floorMap.get(r.floorId) || r.floorId}`.toLowerCase();
        if (!floorName.includes(qa)) return false;
      }
      if (ql) {
        const lineName = `${lineMap.get(`${r.floorId}::${r.lineId}`) || r.lineId}`.toLowerCase();
        if (!lineName.includes(ql)) return false;
      }
      if (qs && !r.sensorId.toLowerCase().includes(qs)) return false;
      if (qi) {
        const names = ["A", "B", "C", "D"].map((ch) => (r.channels[ch as Channel]?.installName || "").toLowerCase());
        if (!names.some((n) => n.includes(qi))) return false;
      }
      return true;
    });
  }, [groupedRows, appliedFloorName, appliedLineName, appliedSensorId, appliedInstallName, floorMap, lineMap]);

  const floorNameOptions = useMemo(() => Array.from(new Set(Array.from(floorMap.values()))), [floorMap]);
  const lineNameOptions = useMemo(() => Array.from(new Set(Array.from(lineMap.values()))), [lineMap]);

  const formFloors = useMemo(() => listFloorsByFacility(facilityId), [facilityId, rows.length]);
  const formLines = useMemo(() => listLinesByFacilityFloor(facilityId, dFloorId), [facilityId, dFloorId, rows.length]);
  const selectedFacilityName = useMemo(
    () => facilities.find((f) => f.facilityId === facilityId)?.facilityName || facilityId,
    [facilities, facilityId],
  );

  const onClear = () => {
    setQFloorName("");
    setQLineName("");
    setQSensorId("");
    setQInstallName("");
    setAppliedFloorName("");
    setAppliedLineName("");
    setAppliedSensorId("");
    setAppliedInstallName("");
  };

  const onSearch = () => {
    setAppliedFloorName(qFloorName);
    setAppliedLineName(qLineName);
    setAppliedSensorId(qSensorId);
    setAppliedInstallName(qInstallName);
  };

  function resetFormByFloor(nextFloor: string) {
    const nextLines = listLinesByFacilityFloor(facilityId, nextFloor);
    setDFloorId(nextFloor);
    setDLineId(nextLines[0]?.lineId || "");
  }

  const openNew = () => {
    const defaultFloor = formFloors[0]?.floorId || "";
    resetFormByFloor(defaultFloor);
    setDSensorId("");
    setDSensorModel("EM-B01T");
    setDMeasurementMode("DETAIL");
    setDFrequency("50Hz");
    setDRemark("");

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
  };

  const openEdit = (row: GroupedRow) => {
    setDFloorId(row.floorId || "");
    setDLineId(row.lineId || "");
    setDSensorId(row.sensorId);
    setDSensorModel(row.sensorModel);
    setDMeasurementMode(row.measurementMode || "DETAIL");
    setDFrequency(row.frequency || "50Hz");
    setDRemark(row.channels.A?.remark || row.channels.B?.remark || row.channels.C?.remark || row.channels.D?.remark || "");

    const a0 = circuitFromSetting(row.channels.A, "THREE_PHASE_3WIRE");
    const b0 = circuitFromSetting(row.channels.B, a0.target);
    const c0 = circuitFromSetting(row.channels.C, "THREE_PHASE_3WIRE");
    const d0 = circuitFromSetting(row.channels.D, c0.target);

    setAbTarget(a0.target);
    setCdTarget(c0.target);
    setA(a0);
    setB(b0);
    setC(c0);
    setD(d0);
    setAbError("");
    setCdError("");
    setModalOpen(true);
  };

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
  }, [abTarget]);

  useEffect(() => {
    if (DEP_RULE[abTarget] !== "AUTO") return;
    setB((prev) => ({ ...prev, powerPhase: a.powerPhase, ct: a.ct }));
  }, [a.powerPhase, a.ct, abTarget]);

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
  }, [cdTarget]);

  useEffect(() => {
    if (DEP_RULE[cdTarget] !== "AUTO") return;
    setD((prev) => ({ ...prev, powerPhase: c.powerPhase, ct: c.ct }));
  }, [c.powerPhase, c.ct, cdTarget]);

  const saveModal = () => {
    if (!planId || !facilityId) return;

    const required: Array<[string, string]> = [
      ["エリア", dFloorId],
      ["ライン", dLineId],
      ["sensorId", dSensorId],
      ["型番", dSensorModel],
    ];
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

    const abDep = DEP_RULE[abTarget];
    const cdDep = DEP_RULE[cdTarget];
    const aFixed = { ...a, target: abTarget, powerFactor: clampPF(a.powerFactor) };
    let bFixed = { ...b, target: abTarget, powerFactor: clampPF(b.powerFactor) };
    if (abDep === "AUTO") bFixed = { ...bFixed, powerPhase: aFixed.powerPhase, ct: aFixed.ct };

    const cFixed = { ...c, target: cdTarget, powerFactor: clampPF(c.powerFactor) };
    let dFixed = { ...d, target: cdTarget, powerFactor: clampPF(d.powerFactor) };
    if (cdDep === "AUTO") dFixed = { ...dFixed, powerPhase: cFixed.powerPhase, ct: cFixed.ct };

    const upserts: Array<[Channel, Circuit]> = [
      ["A", aFixed],
      ["B", bFixed],
      ["C", cFixed],
      ["D", dFixed],
    ];

    for (const [ch, circ] of upserts) {
      upsertPlanSensorSetting({
        planId,
        facilityId,
        floorId: dFloorId,
        lineId: dLineId,
        sensorId: dSensorId.trim(),
        sensorModel: dSensorModel.trim(),
        measurementMode: dMeasurementMode,
        frequency: dFrequency,
        channel: ch,
        installName: circ.installationName,
        powerTarget: circ.target,
        phaseEnabled: circ.phaseEnabled,
        powerPhase: circ.powerPhase,
        powerFactor: circ.powerFactor,
        ctConnection: circ.ct,
        isActive: true,
        remark: dRemark,
      });
    }

    setRows(listPlanSensorSettings());
    setModalOpen(false);
  };

  const onDelete = (row: GroupedRow) => {
    if (!window.confirm("削除しますか？")) return;
    deletePlanSensorSettings(row.ids);
    setRows(listPlanSensorSettings());
  };

  const onExportCsv = () => {
    const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const content = toCsv(rows.filter((r) => r.facilityId === facilityId && r.planId === planId));
    downloadText(`sensor-plan-${facilityId || "all"}-${planId || "none"}-${ymd}.csv`, content);
  };

  const onBulkClick = () => {
    setCsvError("");
    setCsvText("");
    setCsvModalOpen(true);
  };

  const applyCsv = () => {
    if (!planId || !facilityId) return;
    const lines = csvText.split(/\r?\n/).filter((x) => x.length > 0);
    if (lines.length < 2 || lines[0] !== CSV_HEADER) {
      setCsvError(`ヘッダーは ${CSV_HEADER} です。`);
      return;
    }
    for (let i = 1; i < lines.length; i += 1) {
      const c = lines[i].split(",");
      if (c.length < 9) continue;
      const rowFacilityId = String(c[0] || "").trim() || facilityId;
      if (rowFacilityId !== facilityId) continue;
      upsertPlanSensorSetting({
        planId,
        facilityId: rowFacilityId,
        floorId: String(c[1] || "").trim(),
        lineId: String(c[2] || "").trim(),
        sensorId: String(c[3] || "").trim(),
        sensorModel: String(c[4] || "").trim(),
        channel: (String(c[5] || "A").trim().toUpperCase() as Channel),
        installName: String(c[6] || "").trim(),
        measurementMode: "DETAIL",
        frequency: "50Hz",
        isActive: String(c[7] || "true").trim().toLowerCase() !== "false",
        remark: String(c[8] || "").trim(),
      });
    }
    setRows(listPlanSensorSettings());
    setCsvModalOpen(false);
    setCsvError("");
    setCsvText("");
  };

  return (
    <div className="smPage">
      <h1 className="smH1">【計画】センサーマスタ管理</h1>

      <section className="smCard">
        <div className="smCardTitleRow">
          <div className="smCardTitle">検索</div>
          <div className="smCardHint">{selectedPlan ? `対象計画: ${selectedPlan.planName}` : "対象計画: 未選択"}</div>
        </div>

        <div className="smFiltersGrid2" style={{ marginBottom: 12 }}>
          <div className="smField smCombo">
            <label>対象工場</label>
            <select value={facilityId} onChange={(e) => setFacilityId(e.target.value)}>
              <option value="">選択してください</option>
              {facilities.map((f) => (
                <option key={f.facilityId} value={f.facilityId}>
                  {f.facilityName} ({f.facilityId})
                </option>
              ))}
            </select>
          </div>
          <div className="smField smCombo">
            <label>対象計画</label>
            <select value={planId} onChange={(e) => setPlanId(e.target.value)}>
              <option value="">選択してください</option>
              {plans.map((p) => (
                <option key={p.planId} value={p.planId}>
                  {p.planName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="smPlanFiltersGrid4">
          <div className="smField smCombo">
            <label>エリア名（areaName）</label>
            <select value={qFloorName} onChange={(e) => setQFloorName(e.target.value)}>
              <option value="">すべて</option>
              {floorNameOptions.map((v) => (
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
          <div className="smField">
            <label>センサーID</label>
            <input value={qSensorId} onChange={(e) => setQSensorId(e.target.value)} placeholder="例：SENSOR-0001" />
          </div>
          <div className="smField">
            <label>設置場所名（A/B/C/D）</label>
            <input value={qInstallName} onChange={(e) => setQInstallName(e.target.value)} placeholder="例：Aライン主盤" />
          </div>
        </div>

        <div className="smFiltersActions">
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
        <button className="smBtn smBtnPrimary" type="button" onClick={openNew} disabled={!planId}>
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
                <th>型番</th>
                <th>センサーID</th>
                <th>設置場所名（A/B/C/D）</th>
                <th>測定方式</th>
                <th>周波数</th>
                <th>更新日時</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="smEmpty">
                    （0件）ここに一覧が表示されます
                  </td>
                </tr>
              ) : (
                visibleRows.map((r) => (
                  <tr key={r.key}>
                    <td>{facilities.find((f) => f.facilityId === r.facilityId)?.facilityName || r.facilityId}</td>
                    <td>{floorMap.get(r.floorId || "") || r.floorId || "-"}</td>
                    <td>{lineMap.get(`${r.floorId || ""}::${r.lineId || ""}`) || r.lineId || "-"}</td>
                    <td>{r.sensorModel}</td>
                    <td>{r.sensorId}</td>
                    <td>
                      A:{r.channels.A?.installName || "-"} / B:{r.channels.B?.installName || "-"} / C:{r.channels.C?.installName || "-"} / D:{r.channels.D?.installName || "-"}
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
        <div className="smFormGrid3">
          <div className="smField smCombo">
            <label>工場名（facilityName）<span className="smReq">*</span></label>
            <input value={selectedFacilityName} readOnly />
            <small>▼</small>
          </div>

          <div className="smField">
            <label>エリア<span className="smReq">*</span></label>
            <select value={dFloorId} onChange={(e) => resetFormByFloor(e.target.value)}>
              <option value="">選択してください</option>
              {formFloors.map((f) => (
                <option key={f.floorId} value={f.floorId}>
                  {f.floorName} ({f.floorId})
                </option>
              ))}
            </select>
          </div>

          <div className="smField">
            <label>ライン<span className="smReq">*</span></label>
            <select value={dLineId} onChange={(e) => setDLineId(e.target.value)}>
              <option value="">選択してください</option>
              {formLines.map((l) => (
                <option key={l.lineId} value={l.lineId}>
                  {l.lineName} ({l.lineId})
                </option>
              ))}
            </select>
          </div>

          <div className="smField">
            <label>センサーID<span className="smReq">*</span></label>
            <input value={dSensorId} onChange={(e) => setDSensorId(e.target.value)} />
          </div>

          <div className="smField">
            <label>型番<span className="smReq">*</span></label>
            <input value={dSensorModel} onChange={(e) => setDSensorModel(e.target.value)} />
          </div>

          <div className="smField">
            <label>測定方式<span className="smReq">*</span></label>
            <select value={dMeasurementMode} onChange={(e) => setDMeasurementMode(e.target.value as MeasurementMode)}>
              <option value="SIMPLE">簡易測定（SIMPLE）</option>
              <option value="DETAIL">詳細測定（DETAIL）</option>
            </select>
          </div>

          <div className="smField">
            <label>周波数<span className="smReq">*</span></label>
            <select value={dFrequency} onChange={(e) => setDFrequency(e.target.value as Frequency)}>
              <option value="50Hz">50Hz</option>
              <option value="60Hz">60Hz</option>
            </select>
          </div>
        </div>

        <hr className="smDivider" />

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
        />

        <div className="smModalActions" style={{ marginTop: 14 }}>
          <button className="smBtn smBtnGhost" type="button" onClick={() => setModalOpen(false)}>
            キャンセル
          </button>
          <button className="smBtn smBtnPrimary" type="button" onClick={saveModal}>
            保存
          </button>
        </div>
      </Modal>

      <Modal open={csvModalOpen} title="CSV一括登録（計画）" onClose={() => setCsvModalOpen(false)}>
        <div className="smField">
          <label>CSVテキスト</label>
          <div className="smCsvHelp" style={{ marginBottom: 8 }}>
            ヘッダー: <code>{CSV_HEADER}</code>
          </div>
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
            style={{ marginBottom: 8 }}
          />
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
        <div className="smModalActions" style={{ marginTop: 14 }}>
          <button className="smBtn smBtnGhost" type="button" onClick={() => setCsvModalOpen(false)}>
            キャンセル
          </button>
          <button className="smBtn smBtnPrimary" type="button" onClick={applyCsv}>
            適用
          </button>
        </div>
      </Modal>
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
}) {
  const { title, leftLabel, rightLabel, target, setTarget, left, setLeft, right, setRight, depRule, depTextAuto, depTextManual, error } = props;

  const rightDisabled = depRule === "AUTO";
  const leftPhaseOptions = PHASE_OPTIONS[target];
  const rightPhaseOptions = depRule === "AUTO" ? [left.powerPhase] : depRule;

  return (
    <div className="smPairBlock">
      <div className="smPairHead">
        <h4>{title}</h4>
        <div className="smTargetSelect">
          <span className="smPill">計測対象<span className="smReq">*</span></span>
          <div className="smSeg" role="tablist">
            <button type="button" className={target === "THREE_PHASE_3WIRE" ? "active" : ""} onClick={() => setTarget("THREE_PHASE_3WIRE")}>三相3線</button>
            <button type="button" className={target === "SINGLE_PHASE_3WIRE" ? "active" : ""} onClick={() => setTarget("SINGLE_PHASE_3WIRE")}>単相3線</button>
            <button type="button" className={target === "SINGLE_PHASE_2WIRE" ? "active" : ""} onClick={() => setTarget("SINGLE_PHASE_2WIRE")}>単相2線</button>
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
          <div className="smPairLabel">設置場所名<span className="smReq">*</span></div>
          <div><input value={left.installationName} onChange={(e) => setLeft((p) => ({ ...p, installationName: e.target.value }))} /></div>
          <div><input value={right.installationName} onChange={(e) => setRight((p) => ({ ...p, installationName: e.target.value }))} /></div>
        </div>

        <div className="smPairTableRow">
          <div className="smPairLabel">電源相選択有効<span className="smReq">*</span></div>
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
          <div className="smPairLabel">電源相<span className="smReq">*</span></div>
          <div>
            <select value={left.powerPhase} onChange={(e) => setLeft((p) => ({ ...p, powerPhase: e.target.value as Phase }))}>
              {leftPhaseOptions.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <select value={rightDisabled ? left.powerPhase : right.powerPhase} onChange={(e) => setRight((p) => ({ ...p, powerPhase: e.target.value as Phase }))} disabled={rightDisabled}>
              {rightPhaseOptions.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
        </div>

        <div className="smPairTableRow">
          <div className="smPairLabel">力率（0-100）<span className="smReq">*</span></div>
          <div><input type="number" min={0} max={100} value={left.powerFactor} onChange={(e) => setLeft((p) => ({ ...p, powerFactor: clampPF(Number(e.target.value)) }))} /></div>
          <div><input type="number" min={0} max={100} value={right.powerFactor} onChange={(e) => setRight((p) => ({ ...p, powerFactor: clampPF(Number(e.target.value)) }))} /></div>
        </div>

        <div className="smPairTableRow">
          <div className="smPairLabel">CT接続<span className="smReq">*</span></div>
          <div>
            <select value={left.ct} onChange={(e) => setLeft((p) => ({ ...p, ct: e.target.value as CT }))}>
              {CT_OPTIONS.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </div>
          <div>
            <select value={rightDisabled ? left.ct : right.ct} onChange={(e) => setRight((p) => ({ ...p, ct: e.target.value as CT }))} disabled={rightDisabled}>
              {(rightDisabled ? [left.ct] : CT_OPTIONS).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </div>
        </div>
      </div>

      {error ? <div className="smError">{error}</div> : null}
      <div className="smHint">・三相3線/単相3線：右側の「電源相/CT」は左側と同一（選択不可）<br />・単相2線：右側の「電源相/CT」を選択可能</div>
    </div>
  );
}
