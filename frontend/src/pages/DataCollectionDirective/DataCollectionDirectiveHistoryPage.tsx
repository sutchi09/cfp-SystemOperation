import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./data-collection-directive.css";
import {
  addDirectiveRequest,
  FACILITY_DATA,
  formatJst,
  listDirectiveRequests,
  makeRequestId,
  statusFromLogs,
  type Circuit,
  type DirectiveRequest,
  updateDirectiveRequest,
} from "./store";

const STATUS_LABEL: Record<DirectiveRequest["status"], string> = {
  REGISTERED: "登録済み",
  IN_PROGRESS: "取得中",
  DONE: "完了",
  PARTIAL: "一部失敗",
  CANCELLED: "取消",
};

export default function DataCollectionDirectiveHistoryPage() {
  const navigate = useNavigate();
  const [refreshTick, setRefreshTick] = useState(0);
  const [facilityFilter, setFacilityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [previewRequestId, setPreviewRequestId] = useState<string | null>(null);

  const rows = useMemo(() => {
    const list = listDirectiveRequests().map((x) => ({ ...x, status: statusFromLogs(x) }));
    return list.filter((x) => {
      if (facilityFilter !== "all" && x.facilityId !== facilityFilter) return false;
      if (statusFilter !== "all" && x.status !== statusFilter) return false;
      return true;
    });
  }, [facilityFilter, statusFilter, refreshTick]);

  const canUpdate = (requestId: string) => {
    const target = rows.find((x) => x.requestId === requestId);
    if (!target) return false;
    return target.fetchLogs.length === 0 && target.status === "REGISTERED";
  };

  const updateDirective = (requestId: string) => {
    if (!canUpdate(requestId)) return;
    navigate(`/app/data-collection-directive?editRequestId=${encodeURIComponent(requestId)}`);
  };

  const cancelDirective = (requestId: string) => {
    if (!window.confirm(`requestId=${requestId} を取消しますか？`)) return;
    updateDirectiveRequest(requestId, (old) => ({
      ...old,
      status: "CANCELLED",
    }));
    setRefreshTick((x) => x + 1);
  };

  const viewDirective = (requestId: string) => {
    setPreviewRequestId(requestId);
  };

  const createUpdatableSample = () => {
    const existing = listDirectiveRequests().map((x) => ({ ...x, status: statusFromLogs(x) }));
    const hasUpdatable = existing.some((x) => x.fetchLogs.length === 0 && x.status === "REGISTERED");
    if (hasUpdatable) {
      window.alert("すでに更新可能なデータがあります。");
      return;
    }

    const facilityId = "test-dev";
    const facility = FACILITY_DATA[facilityId];
    const sensors = facility.sensors.slice(0, 2);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const y = yesterday.getFullYear();
    const m = String(yesterday.getMonth() + 1).padStart(2, "0");
    const d = String(yesterday.getDate()).padStart(2, "0");
    const day = `${y}-${m}-${d}`;
    const hours = [9, 10, 11];
    const circuits: Circuit[] = ["A", "B"];

    const targets = sensors.flatMap((s) =>
      circuits.flatMap((c) =>
        hours.map((h) => ({
          sensorId: s.sensorId,
          equipmentId: s.equipmentId,
          lineId: s.lineId,
          circuit: c,
          startAt: `${day}T${String(h).padStart(2, "0")}:00:00+09:00`,
          endAt: `${day}T${String(h + 1).padStart(2, "0")}:00:00+09:00`,
        })),
      ),
    );

    const requestId = makeRequestId();
    addDirectiveRequest({
      requestId,
      facilityId,
      facilityName: facility.facilityName,
      lineId: "all",
      lineName: "全ライン",
      registeredAt: new Date().toISOString(),
      registeredBy: "web-user",
      payloadVersion: 1,
      payloadS3Key: `collection-directives/${facilityId}/${requestId}/payload-v1.json`,
      targets,
      status: "REGISTERED",
      fetchLogs: [],
      completionLogs: [],
    });
    setRefreshTick((x) => x + 1);
    window.alert(`更新テスト用データを作成しました。\nrequestId: ${requestId}`);
  };

  const previewRequest = rows.find((x) => x.requestId === previewRequestId) ?? null;
  const previewModel = useMemo(() => {
    if (!previewRequest) return null;
    const toDayHour = (startAt: string) => {
      const m = startAt.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):/);
      if (!m) return null;
      return { day: m[1], hour: Number(m[2]) };
    };
    const daySet = new Set<string>();
    const hourSet = new Set<number>();
    const rowSet = new Set<string>();
    const cellSet = new Set<string>();
    previewRequest.targets.forEach((t) => {
      const dh = toDayHour(t.startAt);
      if (!dh) return;
      daySet.add(dh.day);
      hourSet.add(dh.hour);
      const rowKey = `${t.sensorId}|${t.circuit}`;
      rowSet.add(rowKey);
      cellSet.add(`${rowKey}|${dh.day}|${dh.hour}`);
    });
    const days = Array.from(daySet).sort();
    const hours = Array.from(hourSet).sort((a, b) => a - b);
    const sensors = FACILITY_DATA[previewRequest.facilityId]?.sensors ?? [];
    const sensorMap = new Map(sensors.map((s) => [s.sensorId, s]));
    const rows = Array.from(rowSet).map((rk) => {
      const [sensorId, circuit] = rk.split("|");
      return {
        rowKey: rk,
        sensorId,
        circuit,
        equipmentName: sensorMap.get(sensorId)?.equipmentName ?? sensorId,
        lineName: sensorMap.get(sensorId)?.lineName ?? "-",
      };
    });
    return { days, hours, rows, cellSet };
  }, [previewRequest]);

  return (
    <div className="dcdPage">
      <h1 className="dcdTitle">センサーデータ収集指示（参照）</h1>
      <p className="dcdSub">端末取得履歴・完了通知・取消/更新を管理する画面です。</p>

      <section className="dcdCard">
        <div className="dcdCardHead">
          <h2>登録済み収集指示</h2>
          <p>「未取得」の指示のみ更新可能。取消は全件で実行可能です。</p>
        </div>
        <div className="dcdBody">
          <div className="dcdGrid2">
            <label className="dcdField">
              <span>工場フィルタ</span>
              <select value={facilityFilter} onChange={(e) => setFacilityFilter(e.target.value)}>
                <option value="all">すべて</option>
                {Object.keys(FACILITY_DATA).map((id) => (
                  <option key={id} value={id}>{FACILITY_DATA[id].facilityName}</option>
                ))}
              </select>
            </label>
            <label className="dcdField">
              <span>状態フィルタ</span>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">すべて</option>
                <option value="REGISTERED">{STATUS_LABEL.REGISTERED}</option>
                <option value="IN_PROGRESS">{STATUS_LABEL.IN_PROGRESS}</option>
                <option value="DONE">{STATUS_LABEL.DONE}</option>
                <option value="PARTIAL">{STATUS_LABEL.PARTIAL}</option>
                <option value="CANCELLED">{STATUS_LABEL.CANCELLED}</option>
              </select>
            </label>
          </div>
          <div className="dcdActions" style={{ marginBottom: 10 }}>
            <button type="button" className="dcdBtn" onClick={createUpdatableSample}>
              更新テストデータ作成
            </button>
          </div>

          <table className="dcdResultTable">
            <thead>
              <tr>
                <th>requestId</th>
                <th>登録日時</th>
                <th>工場 / ライン</th>
                <th>payload</th>
                <th>対象件数</th>
                <th>端末取得</th>
                <th>完了通知</th>
                <th>状態</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const updatable = canUpdate(r.requestId);
                return (
                  <tr key={r.requestId}>
                    <td>{r.requestId}</td>
                    <td>{formatJst(r.registeredAt)}</td>
                    <td>{r.facilityName} / {r.lineName}</td>
                    <td>{r.payloadS3Key}</td>
                    <td>{r.targets.length}</td>
                    <td>
                      {r.fetchLogs.length === 0
                        ? "クライアントが未取得"
                        : `${r.fetchLogs.length}件（最新: ${formatJst(r.fetchLogs[r.fetchLogs.length - 1].fetchedAt)}）`}
                    </td>
                    <td>
                      {r.completionLogs.length === 0
                        ? "-"
                        : `${r.completionLogs.length}件（最新: ${formatJst(r.completionLogs[r.completionLogs.length - 1].completedAt)}）`}
                    </td>
                    <td>{STATUS_LABEL[r.status]}</td>
                    <td>
                      <div className="dcdActions">
                        <button className="dcdBtn" type="button" onClick={() => viewDirective(r.requestId)}>確認</button>
                        <button className="dcdBtn" type="button" disabled={!updatable} onClick={() => updateDirective(r.requestId)}>更新</button>
                        <button className="dcdBtn" type="button" onClick={() => cancelDirective(r.requestId)}>取消</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="emptyRow">該当データがありません。</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {previewRequest && previewModel ? (
        <div className="dcdModalOverlay" onClick={() => setPreviewRequestId(null)}>
          <div className="dcdModal" onClick={(e) => e.stopPropagation()}>
            <div className="dcdModalHead">
              <h3>収集指示プレビュー</h3>
              <button type="button" className="dcdBtn" onClick={() => setPreviewRequestId(null)}>閉じる</button>
            </div>
            <div className="dcdModalMeta">
              <span>requestId: {previewRequest.requestId}</span>
              <span>工場: {previewRequest.facilityName}</span>
              <span>対象件数: {previewRequest.targets.length}</span>
            </div>
            <div className="dcdCalendarScroll">
              <table
                className="dcdCalendar dcdCalendarPreview"
                style={{ ["--preview-hour-cols" as string]: String(Math.max(1, previewModel.days.length * previewModel.hours.length)) }}
              >
                <colgroup>
                  <col className="previewSensorCol" />
                  {previewModel.days.flatMap((d) =>
                    previewModel.hours.map((h) => <col key={`col-${d}-${h}`} className="previewHourCol" />),
                  )}
                </colgroup>
                <thead>
                  <tr>
                    <th rowSpan={2} className="leftHead">センサー</th>
                    {previewModel.days.map((d) => (
                      <th key={d} colSpan={previewModel.hours.length} className="dayHead">
                        {d}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {previewModel.days.flatMap((d) =>
                      previewModel.hours.map((h) => (
                        <th key={`${d}-${h}`} className="hourHead">{h}</th>
                      )),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {previewModel.rows.map((r) => (
                    <tr key={r.rowKey}>
                      <td className="sensorCol">
                        <strong>{r.equipmentName}</strong>
                        <small>{r.lineName} / {r.sensorId} / {r.circuit}回路</small>
                      </td>
                      {previewModel.days.flatMap((d) =>
                        previewModel.hours.map((h) => {
                          const k = `${r.rowKey}|${d}|${h}`;
                          const on = previewModel.cellSet.has(k);
                          return (
                            <td key={k} className="cellCol">
                              <div className={`cellDot ${on ? "target" : "empty"}`}>{on ? "■" : ""}</div>
                            </td>
                          );
                        }),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
