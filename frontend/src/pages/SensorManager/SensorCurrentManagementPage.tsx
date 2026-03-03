import { useMemo, useState } from "react";
import Modal from "../../components/ui/Modal";
import {
  deleteCurrentSensorSettings,
  listCurrentSensorSettings,
  listFacilitiesFromCurrentMaster,
  type SensorSetting,
  upsertCurrentSensorSetting,
} from "./localSensorMockApi";
import "./sensor-manager-split.css";

type SelectedNode = { type: "all" } | { type: "facility"; facilityId: string };

export default function SensorCurrentManagementPage() {
  const [facilities] = useState(listFacilitiesFromCurrentMaster());
  const [rows, setRows] = useState<SensorSetting[]>(listCurrentSensorSettings());
  const [selected, setSelected] = useState<SelectedNode>({ type: "all" });
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [treeFilter, setTreeFilter] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState({
    facilityId: "",
    sensorId: "",
    sensorModel: "EM-B01T",
    channel: "A",
    installName: "",
    isActive: true,
    remark: "",
  });

  const filteredFacilities = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    if (!q) return facilities;
    return facilities.filter((f) => `${f.facilityId} ${f.facilityName}`.toLowerCase().includes(q));
  }, [facilities, treeFilter]);

  const visibleRows = useMemo(() => {
    if (selected.type === "all") return rows;
    return rows.filter((x) => x.facilityId === selected.facilityId);
  }, [rows, selected]);

  const addOrUpdate = () => {
    if (!draft.facilityId || !draft.sensorId || !draft.installName) return;
    upsertCurrentSensorSetting({
      facilityId: draft.facilityId,
      sensorId: draft.sensorId,
      sensorModel: draft.sensorModel,
      channel: draft.channel as any,
      installName: draft.installName,
      isActive: draft.isActive,
      remark: draft.remark,
    });
    setRows(listCurrentSensorSettings());
    setModalOpen(false);
  };

  const deleteSelected = () => {
    if (checkedIds.length === 0) return;
    deleteCurrentSensorSettings(checkedIds);
    setRows(listCurrentSensorSettings());
    setCheckedIds([]);
  };

  return (
    <div className="smxPage">
      <div className="smxHeader">
        <h1>【稼働中】センサーマスタ管理</h1>
      </div>

      <section className="smxCard">
        <div className="smxLayout">
          <div className="smxTree">
            <div className={`smxNode ${selected.type === "all" ? "is-selected" : ""}`}>
              <button type="button" onClick={() => setSelected({ type: "all" })}>全体</button>
            </div>
            <input className="smxInput" value={treeFilter} onChange={(e) => setTreeFilter(e.target.value)} placeholder="工場検索" />
            {filteredFacilities.map((f) => (
              <div key={f.facilityId} className={`smxNode ${selected.type === "facility" && selected.facilityId === f.facilityId ? "is-selected" : ""}`}>
                <button type="button" onClick={() => setSelected({ type: "facility", facilityId: f.facilityId })}>
                  {f.facilityName} ({f.facilityId})
                </button>
              </div>
            ))}
          </div>
          <div className="smxMain">
            <div className="smxActions">
              <button className="smxBtn" type="button" onClick={() => setModalOpen(true)}>追加/更新</button>
              <button className="smxBtn smxDanger" type="button" onClick={deleteSelected}>削除</button>
            </div>
            <div className="smxTableWrap">
            <table className="smxTable">
              <thead>
                <tr>
                  <th />
                  <th>工場</th>
                  <th>センサーID</th>
                  <th>型番</th>
                  <th>回路</th>
                  <th>設置場所名</th>
                  <th>状態</th>
                  <th>更新日時</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" checked={checkedIds.includes(r.id)} onChange={() => setCheckedIds((prev) => prev.includes(r.id) ? prev.filter((x) => x !== r.id) : [...prev, r.id])} /></td>
                    <td>{r.facilityId}</td>
                    <td>{r.sensorId}</td>
                    <td>{r.sensorModel}</td>
                    <td>{r.channel}</td>
                    <td>{r.installName}</td>
                    <td>{r.isActive ? "稼働" : "停止"}</td>
                    <td>{new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(r.updatedAt))}</td>
                  </tr>
                ))}
                {visibleRows.length === 0 ? <tr><td colSpan={8} className="smxEmpty">データがありません</td></tr> : null}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      </section>

      <Modal open={modalOpen} title="センサー設定（稼働中）" onClose={() => setModalOpen(false)}>
        <div className="smxForm">
          <label>工場
            <select className="smxInput" value={draft.facilityId} onChange={(e) => setDraft((p) => ({ ...p, facilityId: e.target.value }))}>
              <option value="">選択してください</option>
              {facilities.map((f) => <option key={f.facilityId} value={f.facilityId}>{f.facilityName} ({f.facilityId})</option>)}
            </select>
          </label>
          <label>センサーID<input className="smxInput" value={draft.sensorId} onChange={(e) => setDraft((p) => ({ ...p, sensorId: e.target.value }))} /></label>
          <label>型番<input className="smxInput" value={draft.sensorModel} onChange={(e) => setDraft((p) => ({ ...p, sensorModel: e.target.value }))} /></label>
          <label>回路
            <select className="smxInput" value={draft.channel} onChange={(e) => setDraft((p) => ({ ...p, channel: e.target.value }))}>
              <option value="A">A</option><option value="B">B</option><option value="C">C</option><option value="D">D</option>
            </select>
          </label>
          <label>設置場所名<input className="smxInput" value={draft.installName} onChange={(e) => setDraft((p) => ({ ...p, installName: e.target.value }))} /></label>
          <label>備考<input className="smxInput" value={draft.remark} onChange={(e) => setDraft((p) => ({ ...p, remark: e.target.value }))} /></label>
          <div className="smxFormActions">
            <button className="smxBtn" type="button" onClick={() => setModalOpen(false)}>キャンセル</button>
            <button className="smxBtn" type="button" onClick={addOrUpdate}>保存</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
