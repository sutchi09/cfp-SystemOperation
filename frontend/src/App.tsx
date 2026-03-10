// src/App.tsx
import React, { useMemo, useState } from "react";
import { Routes, Route, Navigate, Outlet } from "react-router-dom";

import Login from "./pages/Login/Login";

import AppHeader from "./components/AppHeader";
import Sidebar from "./components/Sidebar";

import SensorDataDownloadPage from "./pages/SensorDataDownload/SensorDataDownloadPage";
import DataCollectionDirectivePage from "./pages/DataCollectionDirective/DataCollectionDirectivePage";
import DataCollectionDirectiveHistoryPage from "./pages/DataCollectionDirective/DataCollectionDirectiveHistoryPage";
import SensorManagerPage from "./pages/SensorManager/SensorManagerPage";
import SensorPlanManagementPage from "./pages/SensorManager/SensorPlanManagementPage";
import FacilityHierarchyPage from "./pages/FacilityHierarchy/FacilityHierarchyPage";
import FacilityPlanManagementPage from "./pages/FacilityHierarchy/FacilityPlanManagementPage";
import FacilityMasterProposalPage from "./pages/FacilityHierarchy/FacilityMasterProposalPage";

function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const sidebarWidth = useMemo(() => (collapsed ? 56 : 240), [collapsed]);

  const wrap: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: `${sidebarWidth}px 1fr`,
    gridTemplateRows: "56px 1fr",
    minHeight: "100vh",
    background: "#f3f6fb",
  };

  // ★追加：ヘッダーは全幅（1行目の1-2列を跨ぐ）
  const headerWrap: React.CSSProperties = {
    gridColumn: "1 / 3",
    gridRow: "1 / 2",
  };

  // ★追加：サイドバーは左列（2行目）
  const sidebarWrap: React.CSSProperties = {
    gridColumn: "1 / 2",
    gridRow: "2 / 3",
  };

  // 右側メイン
  const main: React.CSSProperties = {
    gridColumn: "2 / 3",
    gridRow: "2 / 3",
    padding: 16,
    boxSizing: "border-box",
  };

  const contentWrap: React.CSSProperties = {
    maxWidth: 1560,
    margin: "0 auto",
  };

  return (
    <div style={wrap}>
      <div style={headerWrap}>
        <AppHeader
          title="CFP Portal"
          collapsed={collapsed}
          onToggle={() => setCollapsed((p) => !p)}
        />
      </div>

      <div style={sidebarWrap}>
        <Sidebar collapsed={collapsed} width={sidebarWidth} />
      </div>

      <main style={main}>
        <div style={contentWrap}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}

function App() {
  return (
    <Routes>
      {/* ルートアクセスは /login にリダイレクト */}
      <Route path="/" element={<Navigate to="/login" replace />} />

      {/* ログイン画面 */}
      <Route path="/login" element={<Login />} />

      {/* ログイン後：/app 配下 */}
      <Route path="/app" element={<AppLayout />}>
        {/* /app に来たら /app/sensor-data に飛ばす */}
        <Route index element={<Navigate to="/app/sensor-data" replace />} />

        <Route path="sensor-data" element={<SensorDataDownloadPage />} />
        <Route path="data-collection-directive" element={<DataCollectionDirectivePage />} />
        <Route path="data-collection-directive-history" element={<DataCollectionDirectiveHistoryPage />} />
        <Route path="sensors" element={<Navigate to="/app/sensors-current" replace />} />
        <Route path="sensors-current" element={<SensorManagerPage />} />
        <Route path="sensors-plan" element={<SensorPlanManagementPage />} />
      <Route path="hierarchy" element={<FacilityHierarchyPage />} />
        <Route path="hierarchy-plan" element={<FacilityPlanManagementPage />} />
        <Route path="hierarchy-proposal" element={<FacilityMasterProposalPage />} />
      </Route>

      {/* 想定外のURLは全部 /login に飛ばす */}
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}

export default App;
