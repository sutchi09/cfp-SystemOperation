// src/pages/SensorDataDownload/SensorDataDownloadPage.tsx

import { useEffect, useMemo, useRef, useState } from "react";
import "./sensor-data-download.css";
import { createZip, getFileDownloadUrl, listFiles, type FilesIndexResponse } from "../../lib/api";

type Filters = {
  facilityName: string;
  sensorId: string;
  recordCycle: string; // "all" | "00" | "01" | "60" | "__unknown__"
  from: string; // YYYYMMDDhh（ファイルの dataStart/dataEnd と範囲重なり判定）
  to: string; // YYYYMMDDhh
};

type Row = {
  key: string;
  fileId: string;
  facilityName: string;
  sensorId: string;
  equipmentName: string; // 常に "-"
  recordCycle: string;
  dataStart: string; // YYYYMMDDhh
  dataEnd: string; // YYYYMMDDhh
  fileName: string;
};

const CYCLE_LABELS: Record<string, string> = {
  "00": "リアルタイム値",
  "01": "1分値",
  "05": "5分値",
  "30": "30分値",
  "60": "60分値",
};
const UNKNOWN_CYCLE_VALUE = "__unknown__";

function cycleToJaLabel(cycle: string): string {
  const code = String(cycle || "");
  if (!code) return "-";
  return CYCLE_LABELS[code] ?? "-";
}

function formatYmdh(v: string): string {
  if (!/^\d{10}$/.test(v)) return "-";
  const y = v.slice(0, 4);
  const m = v.slice(4, 6);
  const d = v.slice(6, 8);
  const h = v.slice(8, 10);
  return `${y}/${m}/${d} ${h}:00`;
}

const DOWNLOAD_GREEN = "#25e352";
const REFRESH_MS = 10 * 60 * 1000; // 10分

function yyyymmddNow(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}${mm}${dd}`;
}

function triggerDownloadUrl(downloadUrl: string, fileName?: string) {
  try {
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.target = "_blank";
    if (fileName) a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    window.open(downloadUrl, "_blank");
  }
}

function formatJstDateTime(d: Date) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${yyyy}/${mm}/${dd} ${hh}:${mi}:${ss}`;
}

function parseFacilityNameFromPath(path: string) {
  // files.json の path は「フルキー（ファイル名込み）」でもOK
  const s = (path ?? "").replace(/^\/+/, "");
  const seg = s.split("/").filter(Boolean);
  return seg[0] ?? "(unknown)";
}

function isYyyymmddhh(s: string) {
  return /^\d{10}$/.test(s);
}

function parseFileNameParts(name: string) {
  // {型番}_{sensorId}_{開始YYYYMMDDhh}_{終了YYYYMMDDhh}_{cycle}.csv
  const base = name.replace(/\.[^.]+$/, "");
  const parts = base.split("_");

  const model = parts[0] ?? "";
  const sensorId = parts[1] ?? "";
  const dataStart = parts[2] ?? "";
  const dataEnd = parts[3] ?? "";
  const recordCycle = parts[4] ?? "";

  return { model, sensorId, dataStart, dataEnd, recordCycle };
}

function addOneHourYmdh(v: string): string {
  if (!isYyyymmddhh(v)) return v;
  const y = Number(v.slice(0, 4));
  const mo = Number(v.slice(4, 6));
  const d = Number(v.slice(6, 8));
  const h = Number(v.slice(8, 10));
  const dt = new Date(Date.UTC(y, mo - 1, d, h, 0, 0));
  dt.setUTCHours(dt.getUTCHours() + 1);
  const yyyy = String(dt.getUTCFullYear()).padStart(4, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  const hh = String(dt.getUTCHours()).padStart(2, "0");
  return `${yyyy}${mm}${dd}${hh}`;
}

// ファイルの範囲 [fileStart, fileEnd] と検索範囲 [from, to] が重なれば true
function rangeOverlaps(fileStart: string, fileEnd: string, from: string, to: string) {
  if (from && !isYyyymmddhh(from)) return false;
  if (to && !isYyyymmddhh(to)) return false;

  // 命名規則に合わず開始/終了が取れない場合：
  // - 検索範囲が指定されていないなら表示OK
  // - 検索範囲が指定されているなら判定不能なので除外（安全側）
  const fileOk = isYyyymmddhh(fileStart) && isYyyymmddhh(fileEnd);
  if (!fileOk) {
    return !(from || to);
  }

  if (to && fileStart > to) return false;
  if (from && fileEnd < from) return false;
  return true;
}

export default function SensorDataDownloadPage() {
  const [filters, setFilters] = useState<Filters>({
    facilityName: "all",
    sensorId: "",
    recordCycle: "all",
    from: "",
    to: "",
  });

  const [draft, setDraft] = useState<Filters>(filters);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});

  const [index, setIndex] = useState<FilesIndexResponse>({ items: [] });
  const [loadingIndex, setLoadingIndex] = useState(false);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<Date | null>(null);

  const [zipLoading, setZipLoading] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);

  const [singleLoading, setSingleLoading] = useState(false);
  const [singleError, setSingleError] = useState<string | null>(null);

  const timerRef = useRef<number | null>(null);

  async function fetchIndex() {
    setLoadingIndex(true);
    setIndexError(null);
    try {
      const data = await listFiles();
      const items = Array.isArray(data?.items) ? data.items : [];
      setIndex({ generatedAt: data?.generatedAt, items });
      setLastFetchedAt(new Date());
    } catch (e: any) {
      console.error("listFiles failed:", e);
      setIndexError(e?.message || "ファイル一覧の取得に失敗しました。");
    } finally {
      setLoadingIndex(false);
    }
  }

  // 初回取得 + 10分ごと再取得
  useEffect(() => {
    fetchIndex();

    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      fetchIndex();
    }, REFRESH_MS);

    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      timerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows: Row[] = useMemo(() => {
    const items = index?.items ?? [];
    return items.map((it: any) => {
      const facilityName = parseFacilityNameFromPath(it.path);
      const { sensorId, dataStart, dataEnd, recordCycle } = parseFileNameParts(it.name);
      const start = isYyyymmddhh(dataStart) ? dataStart : "";
      let end = isYyyymmddhh(dataEnd) ? dataEnd : "";
      if (start && end && start === end) {
        end = addOneHourYmdh(end);
      }

      const fileId = it.fileId || "";
      const key = fileId || `${it.path ?? ""}#${it.name ?? ""}`;

      return {
        key,
        fileId: fileId || key,
        facilityName,
        sensorId: sensorId || "(unknown)",
        equipmentName: "-",
        recordCycle: recordCycle || "",
        dataStart: start,
        dataEnd: end,
        fileName: it.name || "(unknown)",
      };
    });
  }, [index]);

  const facilities = useMemo(() => {
    const set = new Set(rows.map((r) => r.facilityName));
    return ["all", ...Array.from(set).sort()];
  }, [rows]);

  const cycles = useMemo(() => {
    const known = new Set<string>();
    let hasUnknown = false;
    for (const r of rows) {
      const code = String(r.recordCycle || "");
      if (!code) continue;
      if (CYCLE_LABELS[code]) known.add(code);
      else hasUnknown = true;
    }
    const list = Array.from(known).sort((a, b) => a.localeCompare(b, "en"));
    const out = ["all", ...list];
    if (hasUnknown) out.push(UNKNOWN_CYCLE_VALUE);
    return out;
  }, [rows]);

  const sensorIdOptions = useMemo(() => {
    const set = new Set(rows.map((r) => r.sensorId).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b, "en"));
  }, [rows]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (filters.facilityName !== "all" && r.facilityName !== filters.facilityName) return false;
      if (filters.sensorId && !r.sensorId.toLowerCase().includes(filters.sensorId.toLowerCase())) return false;
      if (filters.recordCycle !== "all") {
        const code = String(r.recordCycle || "");
        if (filters.recordCycle === UNKNOWN_CYCLE_VALUE) {
          if (CYCLE_LABELS[code]) return false;
        } else if (code !== filters.recordCycle) {
          return false;
        }
      }

      if (!rangeOverlaps(r.dataStart, r.dataEnd, filters.from, filters.to)) return false;

      return true;
    });
  }, [rows, filters]);

  const selectedList = useMemo(() => filtered.filter((r) => selectedKeys[r.key]), [filtered, selectedKeys]);

  function toggleAll(checked: boolean) {
    const next: Record<string, boolean> = { ...selectedKeys };
    for (const r of filtered) next[r.key] = checked;
    setSelectedKeys(next);
  }

  function applyFilters() {
    let from = draft.from.trim();
    let to = draft.to.trim();

    if (from && !isYyyymmddhh(from)) {
      alert("開始(YYYYMMDDhh) は10桁で入力してください。例: 2026010709");
      return;
    }
    if (to && !isYyyymmddhh(to)) {
      alert("終了(YYYYMMDDhh) は10桁で入力してください。例: 2026020217");
      return;
    }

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
      recordCycle: "all",
      from: "",
      to: "",
    };
    setDraft(next);
    setFilters(next);
  }

  async function downloadSingle(fileId: string, fallbackName?: string) {
    setSingleError(null);
    setSingleLoading(true);
    try {
      if (!fileId) throw new Error("fileId が空です。");

      const res = await getFileDownloadUrl(fileId);

      if (!res?.downloadUrl) {
        throw new Error("downloadUrl が返ってきませんでした。");
      }

      triggerDownloadUrl(res.downloadUrl, res.fileName || fallbackName);
    } catch (e: any) {
      console.error("downloadSingle failed:", e);
      const msg = e?.message || "単体ダウンロードに失敗しました。";
      setSingleError(msg);
      alert(msg);
    } finally {
      setSingleLoading(false);
    }
  }

  async function onDownload() {
    setZipError(null);
    setSingleError(null);

    if (selectedList.length === 0) {
      alert("ダウンロード対象を選択してください。");
      return;
    }

    // ✅ 単体DL（S3: PreSigned GET URL）
    if (selectedList.length === 1) {
      const r = selectedList[0];
      await downloadSingle(r.fileId, r.fileName);
      return;
    }

    // ✅ 複数一括DL（ZIP）
    setZipLoading(true);
    try {
      const zipName = `cfp-sensordata-${yyyymmddNow()}.zip`;

      // ✅ fileId のみ送信（api.ts の型が厳しければ CreateZipRequest を合わせて修正推奨）
      const req = {
        items: selectedList.map((r) => ({ fileId: r.fileId })),
      };

      const res = await createZip(req as any);

      if (res?.downloadUrl) {
        triggerDownloadUrl(res.downloadUrl, zipName);
        return;
      }

      if (res?.jobId) {
        alert(
          [
            "ZIP作成を開始しました（バックエンド非同期）。",
            `jobId: ${res.jobId}`,
            "",
            "ZIPの準備ができたらダウンロードできる仕組み（ステータス確認API等）を追加予定です。",
          ].join("\n")
        );
        return;
      }

      console.error("createZip response:", res);
      throw new Error("ZIP作成の応答が不正です（downloadUrl/jobId がありません）");
    } catch (e: any) {
      console.error("createZip failed:", e);
      const msg = e?.message || "ZIP作成に失敗しました。";
      setZipError(msg);
      alert(msg);
    } finally {
      setZipLoading(false);
    }
  }

  const fromInvalid = useMemo(() => (draft.from ? !isYyyymmddhh(draft.from.trim()) : false), [draft.from]);
  const toInvalid = useMemo(() => (draft.to ? !isYyyymmddhh(draft.to.trim()) : false), [draft.to]);

  const anyLoading = zipLoading || singleLoading;
  const loadingMessage = loadingIndex
    ? "センサーデータを取得中です..."
    : singleLoading
      ? "ダウンロードURLを取得しています..."
      : zipLoading
        ? "ZIPファイルを作成しています..."
        : null;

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
            <input
              list="sensor-id-options"
              value={draft.sensorId}
              onChange={(e) => setDraft((p) => ({ ...p, sensorId: e.target.value }))}
              placeholder="例: 251100030（入力で曖昧検索）"
            />
            <datalist id="sensor-id-options">
              {sensorIdOptions.map((sid) => (
                <option key={sid} value={sid} />
              ))}
            </datalist>
          </label>

          <label className="field area-equip">
            <div className="label">機器名称</div>
            <input value="-" disabled />
          </label>

          <label className="field area-cycle">
            <div className="label">サイクル</div>
            <select value={draft.recordCycle} onChange={(e) => setDraft((p) => ({ ...p, recordCycle: e.target.value }))}>
              {cycles.map((c) => (
                <option key={c} value={c}>
                  {c === "all" ? "すべて" : c === UNKNOWN_CYCLE_VALUE ? "-" : cycleToJaLabel(c)}
                </option>
              ))}
            </select>
          </label>

          <label className="field area-from">
            <div className="label">開始(YYYYMMDDhh)</div>
            <input
              value={draft.from}
              onChange={(e) => setDraft((p) => ({ ...p, from: e.target.value.trim() }))}
              placeholder="例: 2026010709"
              inputMode="numeric"
            />
            {fromInvalid && <div className="hint" style={{ color: "var(--danger, #d32f2f)" }}>10桁(YYYYMMDDhh)で入力してください</div>}
          </label>

          <label className="field area-to">
            <div className="label">終了(YYYYMMDDhh)</div>
            <input
              value={draft.to}
              onChange={(e) => setDraft((p) => ({ ...p, to: e.target.value.trim() }))}
              placeholder="例: 2026020217"
              inputMode="numeric"
            />
            {toInvalid && <div className="hint" style={{ color: "var(--danger, #d32f2f)" }}>10桁(YYYYMMDDhh)で入力してください</div>}
          </label>

          <div className="area-actions actionsRight">
            <button className="btn btnApply" type="button" onClick={applyFilters}>検索</button>
            <button className="btn btnClear" type="button" onClick={clearFilters}>
              クリア
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="toolbar">
          <div>
            <div className="cardTitle">センサーデータ一覧</div>
            <div className="hint">単体DLは署名URLでS3からCSV、複数DLはZIP（zip名: cfp-sensordata-YYYYMMDD.zip）</div>
          </div>

          <div className="toolbarRight" style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
            <div style={{ fontSize: 12, opacity: 0.85 }}>
              最終取得日時：{lastFetchedAt ? formatJstDateTime(lastFetchedAt) : "—"}
              {loadingIndex ? "（更新中...）" : ""}
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
              <button className="btn" type="button" onClick={() => toggleAll(true)}>
                全選択
              </button>
              <button className="btn" type="button" onClick={() => toggleAll(false)}>
                全解除
              </button>

              <button
                className="btn downloadBtn"
                type="button"
                onClick={onDownload}
                style={{ background: DOWNLOAD_GREEN, opacity: anyLoading ? 0.7 : 1 }}
                disabled={anyLoading}
              >
                {anyLoading ? `処理中...（${selectedList.length}件）` : `選択したファイルをDL（${selectedList.length}件）`}
              </button>
            </div>
          </div>
        </div>

        {indexError && (
          <div className="error-box" style={{ marginTop: 10 }}>
            {indexError}
          </div>
        )}
        {singleError && (
          <div className="error-box" style={{ marginTop: 10 }}>
            {singleError}
          </div>
        )}
        {zipError && (
          <div className="error-box" style={{ marginTop: 10 }}>
            {zipError}
          </div>
        )}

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
                <th>データ開始時刻</th>
                <th>データ終了時刻</th>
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
                  <td className="mono">{formatYmdh(r.dataStart)}</td>
                  <td className="mono">{formatYmdh(r.dataEnd)}</td>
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

      {loadingMessage ? (
        <div className="sdlLoadingOverlay" role="status" aria-live="polite" aria-busy="true">
          <div className="sdlLoadingCard">
            <div className="sdlLoadingSpinner" />
            <div className="sdlLoadingText">{loadingMessage}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
