// import { ReactNode } from "react";
import React from "react";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

type Props = {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
};

export default function Modal({ open, title, children, onClose }: Props) {
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    // Always show modal from top when opened
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [open]);

  if (!open) return null;

  return (
    <div style={styles.backdrop} onMouseDown={onClose}>
      <div style={styles.panel} onMouseDown={(e) => e.stopPropagation()}>
        <div style={styles.header}>
          <div style={styles.title}>{title}</div>
          <button style={styles.close} onClick={onClose} type="button">×</button>
        </div>
        <div ref={bodyRef} style={styles.body}>{children}</div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.35)",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    padding: "20px 16px",
    overflowY: "auto",
    zIndex: 50,
  },
  panel: {
    width: "min(820px, 100%)",
    maxHeight: "calc(100vh - 32px)",
    background: "#fff",
    borderRadius: 16,
    border: "1px solid #e6e8ef",
    boxShadow: "0 20px 60px rgba(0,0,0,0.2)",
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "12px 14px",
    background: "#f7f8fb",
    borderBottom: "1px solid #e6e8ef",
  },
  title: { fontWeight: 900 },
  close: {
    border: "none",
    background: "transparent",
    fontSize: 22,
    cursor: "pointer",
    lineHeight: 1,
  },
  body: {
    padding: 14,
    overflowY: "auto",
  },
};
