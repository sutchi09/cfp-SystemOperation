// src/components/Sidebar.tsx
import React from "react";
import { NavLink } from "react-router-dom";

type SidebarProps = {
  collapsed: boolean;
  width: number;
};

export default function Sidebar({ collapsed, width }: SidebarProps) {
  const wrap: React.CSSProperties = {
    gridColumn: "1/2",
    gridRow: "2/3",
    background: "#355c9c",
    color: "#eef2ff",
    width,
    transition: "width 200ms ease",
    overflow: "hidden",
    padding: collapsed ? "10px 0" : "14px 8px",
    position: "sticky",
    top: 56,
    alignSelf: "start",
    height: "calc(100vh - 56px)",
    boxSizing: "border-box",
  };

  const groupTitle: React.CSSProperties = {
    fontWeight: 900,
    fontSize: 12,
    letterSpacing: ".02em",
    opacity: 0.9,
    margin: collapsed ? "12px 6px 6px" : "16px 10px 8px",
  };

  const baseItem: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: 8,
    color: "#eef2ff",
    textDecoration: "none",
    padding: "8px 10px",
    borderRadius: 8,
    margin: "4px 4px",
    fontSize: 14,
    whiteSpace: "nowrap",
    overflow: "hidden",
  };

  const iconStyle: React.CSSProperties = {
    width: 24,
    textAlign: "center",
    fontWeight: 800,
    opacity: 0.95,
    flex: "0 0 24px",
  };

  const Label = ({ children }: { children: React.ReactNode }) =>
    collapsed ? null : <span>{children}</span>;

  return (
    <aside style={wrap} aria-hidden={collapsed}>
      <div style={groupTitle}>{collapsed ? "DL" : "▼ センサーデータ取得"}</div>

      <NavLink
        to="/app/sensor-data"
        style={({ isActive }) => ({
          ...baseItem,
          background: isActive ? "rgba(255,255,255,.14)" : "",
          fontWeight: isActive ? 800 : 600,
        })}
        title="センサーデータDL"
      >
        <span style={iconStyle}>⬇</span>
        <Label>センサーデータDL</Label>
      </NavLink>

      <NavLink
        to="/app/data-collection-directive"
        style={({ isActive }) => ({
          ...baseItem,
          background: isActive ? "rgba(255,255,255,.14)" : "",
          fontWeight: isActive ? 800 : 600,
        })}
        title="データ取得指示（設定）"
      >
        <span style={iconStyle}>🗓</span>
        <Label>データ取得指示（設定）</Label>
      </NavLink>

      <NavLink
        to="/app/data-collection-directive-history"
        style={({ isActive }) => ({
          ...baseItem,
          background: isActive ? "rgba(255,255,255,.14)" : "",
          fontWeight: isActive ? 800 : 600,
        })}
        title="データ取得状況（参照）"
      >
        <span style={iconStyle}>📋</span>
        <Label>データ取得状況（参照）</Label>
      </NavLink>

      <div style={groupTitle}>{collapsed ? "RUN" : "▼ 稼働中設定管理"}</div>

      <NavLink
        to="/app/hierarchy"
        style={({ isActive }) => ({
          ...baseItem,
          background: isActive ? "rgba(255,255,255,.14)" : "",
          fontWeight: isActive ? 800 : 600,
        })}
        title="【稼働中】工場マスタ管理"
      >
        <span style={iconStyle}>🏭</span>
        <Label>【稼働中】工場マスタ管理</Label>
      </NavLink>

      <NavLink
        to="/app/sensors-current"
        style={({ isActive }) => ({
          ...baseItem,
          background: isActive ? "rgba(255,255,255,.14)" : "",
          fontWeight: isActive ? 800 : 600,
        })}
        title="【稼働中】センサーマスタ管理"
      >
        <span style={iconStyle}>⚙</span>
        <Label>【稼働中】センサーマスタ管理</Label>
      </NavLink>

      <div style={groupTitle}>{collapsed ? "PLAN" : "▼ 計画管理"}</div>

      <NavLink
        to="/app/hierarchy-plan"
        style={({ isActive }) => ({
          ...baseItem,
          background: isActive ? "rgba(255,255,255,.14)" : "",
          fontWeight: isActive ? 800 : 600,
        })}
        title="【計画】工場マスタ管理"
      >
        <span style={iconStyle}>🗂</span>
        <Label>【計画】工場マスタ管理</Label>
      </NavLink>

      <NavLink
        to="/app/sensors-plan"
        style={({ isActive }) => ({
          ...baseItem,
          background: isActive ? "rgba(255,255,255,.14)" : "",
          fontWeight: isActive ? 800 : 600,
        })}
        title="【計画】センサーマスタ管理"
      >
        <span style={iconStyle}>🧩</span>
        <Label>【計画】センサーマスタ管理</Label>
      </NavLink>
    </aside>
  );
}
