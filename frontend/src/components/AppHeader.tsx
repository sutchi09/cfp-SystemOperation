// src/components/AppHeader.tsx
import React from "react";
import { useNavigate } from "react-router-dom";
import { clearTokens } from "../lib/auth";

type Props = {
  title?: string;
  collapsed: boolean;
  onToggle: () => void;
};

export default function AppHeader({ title = "CFP Portal", collapsed, onToggle }: Props) {
  const nav = useNavigate();

  const onLogout = () => {
    clearTokens();
    nav("/login", { replace: true });
  };

  return (
    <header style={styles.header}>
      <div style={styles.left}>
        <button
          aria-label="Toggle sidebar"
          onClick={onToggle}
          style={styles.btnToggle}
          title="サイドメニュー表示/非表示"
          type="button"
        >
          {collapsed ? "☰" : "⟨⟨"}
        </button>

        <div style={styles.brand}>
          <div style={styles.logo}>CFP</div>
          <div style={styles.titles}>
            <div style={styles.title}>{title}</div>
          </div>
        </div>
      </div>

      <div style={styles.right}>
        <button style={styles.logoutBtn} type="button" onClick={onLogout}>
          ログアウト
        </button>
      </div>
    </header>
  );
}

const BRAND = "#355c9c";

const styles: Record<string, React.CSSProperties> = {
  header: {
    height: 56,
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 50,
    background: BRAND,
    color: "#fff",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "0 12px",
    boxSizing: "border-box",
    width: "100%",
  },

  left: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    minWidth: 0,
  },

  btnToggle: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 36,
    height: 36,
    borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.35)",
    background: "rgba(255,255,255,0.12)",
    cursor: "pointer",
    fontWeight: 900,
    color: "#ffffff",
    flex: "0 0 36px",
  },

  brand: {
    display: "flex",
    gap: 10,
    alignItems: "center",
    minWidth: 0,
  },

  logo: {
    width: 40,
    height: 40,
    borderRadius: 10,
    background: "rgba(255,255,255,0.16)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: 900,
    letterSpacing: 1,
    flex: "0 0 40px",
  },

  titles: { minWidth: 0 },

  title: {
    fontWeight: 900,
    color: "#ffffff",
    fontSize: 16,
    lineHeight: 1.2,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    maxWidth: 520,
  },

  subtitle: {
    fontSize: 12,
    opacity: 0.9,
    whiteSpace: "nowrap",
  },

  right: { display: "flex", alignItems: "center", gap: 10, flex: "0 0 auto" },

  userChip: {
    fontSize: 12,
    background: "rgba(255,255,255,0.16)",
    padding: "6px 10px",
    borderRadius: 999,
    whiteSpace: "nowrap",
  },

  logoutBtn: {
    background: "#ef4444",
    border: "none",
    color: "#fff",
    padding: "8px 10px",
    borderRadius: 10,
    cursor: "pointer",
    fontWeight: 800,
    whiteSpace: "nowrap",
  },
};
