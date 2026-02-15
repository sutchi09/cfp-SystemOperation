import { useMemo, useState } from "react";
import { MOCK_S3_KEYS } from "../../lib/mock/filesIndex";
import { MOCK_SENSORS } from "../../lib/mock/sensors";
import { parseS3Key } from "../../lib/mock/parseS3Key";
import "./sensor-data-download.css";

type Filters = {
  facilityName: string;
  sensorId: string;
  equipmentName: string;
  recordCycle: string; // "all" | "60s" | "300s" ...
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
};

const DOWNLOAD_GREEN = "#25e352";

function yyyymmddNow(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}${mm}${dd}`;
}

function downloadTextAsFile(fileName: string, content: string, mime = "text/csv;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();

  URL.revokeObjectURL(url);
}

function dateInRange(date: string, from: string, to: string) {
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

export default function SensorDataDownloadPage() {
  const [filters, setFilters] = useState<Filters>({
    facilityName: "all",
    sensorId: "",
    equipmentName: "",
    recordCycle: "all",
    from: "",
    to: "",
  });

  const [draft, setDraft] = useState<Filters>(filters);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});

  const rows = useMemo(() => {
    const sensorMap = new Map(MOCK_SENSORS.map((s) => [`${s.facilityName}::${s.sensorId}`, s]));

    return MOCK_S3_KEYS
      .map((k) => parseS3Key(k))
      .filter(Boolean)
      .map((p) => {
        const sensor = sensorMap.get(`${p!.facilityName}::${p!.sensorId}`);
        return {
          ...p!,
          equipmentName: sensor?.equipmentName ?? "(未登録)",
          sensorName: sensor?.sensorName ?? "(未登録)",
        };
      });
  }, []);

  const facilities = useMemo(() => {
    const set = new Set(rows.map((r) => r.facilityName));
    return ["all", ...Array.from(set).sort()];
  }, [rows]);

  const cycles = useMemo(() => {
    const set = new Set(rows.map((r) => String(r.recordCycle)));
    const list = Array.from(set).sort((a, b) => a.localeCompare(b, "en"));
    return ["all", ...list];
  }, [rows]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (filters.facilityName !== "all" && r.facilityName !== filters.facilityName) return false;
      if (filters.sensorId && !r.sensorId.toLowerCase().includes(filters.sensorId.toLowerCase())) return false;
      if (filters.equipmentName && !r.equipmentName.toLowerCase().includes(filters.equipmentName.toLowerCase()))
        return false;
      if (filters.recordCycle !== "all" && String(r.recordCycle) !== filters.recordCycle) return false;
      if (!dateInRange(r.date, filters.from, filters.to)) return false;
      return true;
    });
  }, [rows, filters]);

  const selectedList = useMemo(() => filtered.filter((r) => selectedKeys[r.key]), [filtered, selectedKeys]);

  function toggleAll(checked: boolean) {
    const next: Record<string, boolean> = { ...selectedKeys };
    for (const r of filtered) next[r.key] = checked;
    setSelectedKeys(next);
  }

  function buildMockCsv(date: string) {
    return ["取得日時,値", `${date} 00:00:00,123`, `${date} 00:01:00,124`].join("\n");
  }

  async function onDownload() {
    if (selectedList.length === 0) {
      alert("ダウンロード対象を選択してください。");
      return;
    }

    if (selectedList.length === 1) {
      const r = selectedList[0];
      const csvMock = buildMockCsv(r.date);
      downloadTextAsFile(r.fileName, csvMock);
      return;
    }

    const zipName = `cfp-sensordata-${yyyymmddNow()}.zip`;
    alert(
      [
        "複数選択ダウンロード（ZIP）はバックエンドで実装する想定です。",
        `想定ZIP名: ${zipName}`,
        "",
        "ZIPはS3ライフサイクルで15分後に削除される想定です。",
      ].join("\n")
    );
  }

  function applyFilters() {
    let from = draft.from;
    let to = draft.to;
    if (from && to && from > to) {
      const tmp = from;
      from = to;
      to = tmp;
    }
    setFilters({ ...draft, from, to });
  }

  function clearFilters() {
    const next: Filters = {
      facilityName: "all",
      sensorId: "",
      equipmentName: "",
      recordCycle: "all",
      from: "",
      to: "",
    };
    setDraft(next);
    setFilters(next);
  }

  return (
    <div className="page">
      <h1 className="h1">センサーデータDL</h1>

      <section className="card">
        <div className="cardTitle">検索・絞り込み</div>

        <div className="filters2">
          <label className="field area-facility">
            <div className="label">工場名</div>
            <select value={draft.facilityName} onChange={(e) => setDraft((p) => ({ ...p, facilityName: e.target.value }))}>
              {facilities.map((f) => (
                <option key={f} value={f}>
                  {f === "all" ? "すべて" : f}
                </option>
              ))}
            </select>
          </label>

          <label className="field area-sensor">
            <div className="label">センサーID</div>
            <input value={draft.sensorId} onChange={(e) => setDraft((p) => ({ ...p, sensorId: e.target.value }))} placeholder="例: SEN001" />
          </label>

          <label className="field area-equip">
            <div className="label">機器名称</div>
            <input value={draft.equipmentName} onChange={(e) => setDraft((p) => ({ ...p, equipmentName: e.target.value }))} placeholder="例: Boiler" />
          </label>

          <label className="field area-cycle">
            <div className="label">サイクル</div>
            <select value={draft.recordCycle} onChange={(e) => setDraft((p) => ({ ...p, recordCycle: e.target.value }))}>
              {cycles.map((c) => (
                <option key={c} value={c}>
                  {c === "all" ? "すべて" : c}
                </option>
              ))}
            </select>
          </label>

          <label className="field area-from">
            <div className="label">開始日</div>
            <input type="date" value={draft.from} onChange={(e) => setDraft((p) => ({ ...p, from: e.target.value }))} />
          </label>

          <label className="field area-to">
            <div className="label">終了日</div>
            <input type="date" value={draft.to} onChange={(e) => setDraft((p) => ({ ...p, to: e.target.value }))} />
          </label>

          <div className="area-actions actionsRight">
            <button className="btn btnApply" type="button" onClick={applyFilters}>
              適用
            </button>
            <button className="btn btnClear" type="button" onClick={clearFilters}>
              クリア
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="toolbar">
          <div>
            <div className="cardTitle">S3データ一覧</div>
            <div className="hint">単体DLはCSV、複数DLはZIP（zip名: cfp-sensordata-YYYYMMDD.zip）</div>
          </div>

          <div className="toolbarRight">
            <button className="btn" type="button" onClick={() => toggleAll(true)}>
              全選択
            </button>
            <button className="btn" type="button" onClick={() => toggleAll(false)}>
              全解除
            </button>

            <button className="btn downloadBtn" type="button" onClick={onDownload} style={{ background: DOWNLOAD_GREEN }}>
              選択したファイルをDL（{selectedList.length}件）
            </button>
          </div>
        </div>

        <div className="tableWrap">
          <table className="tbl">
            <thead>
              <tr>
                <th style={{ width: 54 }}>
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && filtered.every((r) => selectedKeys[r.key])}
                    onChange={(e) => toggleAll(e.target.checked)}
                    aria-label="全選択"
                  />
                </th>
                <th>工場名</th>
                <th>センサーID</th>
                <th>機器名称</th>
                <th>日付</th>
                <th>サイクル</th>
                <th>ファイル名</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.key}>
                  <td>
                    <input
                      type="checkbox"
                      checked={!!selectedKeys[r.key]}
                      onChange={(e) => setSelectedKeys((p) => ({ ...p, [r.key]: e.target.checked }))}
                      aria-label={`select ${r.fileName}`}
                    />
                  </td>
                  <td>{r.facilityName}</td>
                  <td>{r.sensorId}</td>
                  <td>{r.equipmentName}</td>
                  <td>{r.date}</td>
                  <td>{r.recordCycle}</td>
                  <td className="mono">{r.fileName}</td>
                </tr>
              ))}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="empty">
                    条件に一致するデータがありません。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

