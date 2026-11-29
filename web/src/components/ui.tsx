import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { X, AlertTriangle, Info, CheckCircle2, ShieldAlert } from "lucide-react";
import type { DocStatus } from "../lib/types";

// ---------- Toasts ----------

type Toast = { id: number; text: string; error?: boolean };
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, error?: boolean) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, error }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), error ? 6000 : 3000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.error ? "error" : ""}`}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- Modal ----------

export function Modal({ title, onClose, children, footer, size }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: "lg" }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size ?? ""}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close"><X /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** A confirm step built into the page (browser confirm dialogs are not used). */
export function ConfirmButton({ label, confirmLabel, onConfirm, className = "btn", danger }: { label: ReactNode; confirmLabel: string; onConfirm: () => void; className?: string; danger?: boolean }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button className={className} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="row">
      <button className={`btn sm ${danger ? "danger" : "primary"}`} onClick={() => { setAsking(false); onConfirm(); }}>{confirmLabel}</button>
      <button className="btn sm ghost" onClick={() => setAsking(false)}>Cancel</button>
    </span>
  );
}

// ---------- Popover ----------

export function Popover({ trigger, children, className = "" }: { trigger: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      {trigger(open, () => setOpen((o) => !o))}
      {open && <div className={`popover ${className}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

// ---------- Fields ----------

export function Field({ label, hint, error, children, full }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; full?: boolean }) {
  return (
    <label className={`field ${full ? "full" : ""}`}>
      <span>{label}</span>
      {children}
      {hint && <em className="hint" style={{ fontStyle: "normal" }}>{hint}</em>}
      {error && <em className="err" style={{ fontStyle: "normal" }}>{error}</em>}
    </label>
  );
}

// ---------- Status pills ----------

const DOC: Record<DocStatus, [string, string]> = {
  VALID: ["Valid", "ok"],
  EXPIRING: ["Expiring", "warn"],
  URGENT: ["Urgent", "urgent"],
  EXPIRED: ["Expired", "crit"],
  RENEWED: ["Renewed", "accent"],
  NO_EXPIRY: ["No expiry", ""],
};
export const DocPill = ({ status }: { status: DocStatus }) => <span className={`pill ${DOC[status][1]}`}>{DOC[status][0]}</span>;

const GENERIC: Record<string, [string, string]> = {
  TODO: ["To do", ""],
  IN_PROGRESS: ["In progress", "info"],
  DONE: ["Done", "ok"],
  DRAFTED: ["Drafted", "info"],
  IN_REVIEW: ["In review", "warn"],
  SIGNED: ["Signed", "ok"],
  NEW: ["New", "crit"],
  SENT_TO_APD: ["Sent to APD", "ok"],
  FOLLOW_UP: ["Follow-up", "warn"],
  CLOSED: ["Closed", ""],
  CRITICAL: ["Critical", "crit"],
  REPORTABLE: ["Reportable", "warn"],
  PENDING: ["Pending", ""],
  CLEAN: ["Clean", "ok"],
  CORRECTIONS: ["Corrections", "urgent"],
  RESOLVED: ["Resolved", "ok"],
  OPEN: ["Open", "urgent"],
  RESUBMITTED: ["Fixed, to check", "info"],
  AWAITING_APPROVAL: ["Needs approval", "warn"],
  APPROVED: ["Sending", "info"],
  SENT: ["Sent", "ok"],
  FAILED: ["Failed", "crit"],
  CANCELLED: ["Cancelled", ""],
  ENTERED: ["Entered", "info"],
  VERIFIED: ["Verified", "ok"],
  URGENT: ["Urgent", "crit"],
  HIGH: ["High", "urgent"],
  NORMAL: ["Normal", ""],
  LOW: ["Low", ""],
};
export const StatusPill = ({ status }: { status: string }) => {
  const [label, cls] = GENERIC[status] ?? [status, ""];
  return <span className={`pill ${cls}`}>{label}</span>;
};

// ---------- Callout ----------

export function Callout({ tone = "info", children }: { tone?: "info" | "warn" | "crit" | "ok"; children: ReactNode }) {
  const Icon = tone === "crit" ? ShieldAlert : tone === "warn" ? AlertTriangle : tone === "ok" ? CheckCircle2 : Info;
  return (
    <div className={`callout ${tone}`}>
      <Icon />
      <div className="grow">{children}</div>
    </div>
  );
}

// ---------- Small pieces ----------

export const Empty = ({ children }: { children: ReactNode }) => <div className="panel-empty">{children}</div>;

export function Loading() {
  return <div className="page"><p className="muted">Loading…</p></div>;
}

export function ErrorBox({ error }: { error: unknown }) {
  return <Callout tone="crit">{(error as Error)?.message ?? "Something went wrong"}</Callout>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: string; count?: number }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((i) => (
        <button key={i.value} role="tab" aria-selected={value === i.value} className={`tab ${value === i.value ? "active" : ""}`} onClick={() => onChange(i.value)}>
          {i.label}
          {i.count !== undefined && <span className="tab-count">{i.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function PageHead({ title, sub, crumbs, actions }: { title: ReactNode; sub?: ReactNode; crumbs?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="grow">
        {crumbs && <div className="crumbs">{crumbs}</div>}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  );
}
