import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Upload, ExternalLink, Sparkles, Pencil, CheckCircle2, AlertTriangle, XCircle, ShieldCheck } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { Callout, ConfirmButton, DocPill, Field, Modal, Empty } from "./ui";
import { daysLabel, fmtDay, personName } from "../lib/format";
import type { CheckResult, Client, Doc, DocType, Staff } from "../lib/types";

type Intake = {
  intakeId: string;
  suggestion: { typeCode: string | null; personKind: "CLIENT" | "STAFF" | null; personId: string | null; confidence: number; reasons: string[] };
  fields: { typeId: string | null; clientId: string | null; staffId: string | null; issueDate: string | null; expiryDate: string | null };
  fileName: string;
  oneDriveUrl: string | null;
  read: { method: "text" | "ocr" | "none"; confidence: number | null; pages: number };
  check: CheckResult;
};

/** The accuracy check: each item with a tick, a warning or a cross. */
export function CheckList({ result, compact }: { result: CheckResult; compact?: boolean }) {
  const items = compact ? result.checks.filter((c) => c.status !== "ok") : result.checks;
  return (
    <div className="checks">
      {items.map((c) => (
        <div key={c.key} className={`check ${c.status}`}>
          {c.status === "ok" ? <CheckCircle2 size={15} /> : c.status === "warn" ? <AlertTriangle size={15} /> : <XCircle size={15} />}
          <div><b>{c.label}</b>{c.detail && <span className="muted"> · {c.detail}</span>}</div>
        </div>
      ))}
    </div>
  );
}

const METHOD: Record<Intake["read"]["method"], string> = {
  text: "Read from the PDF's text",
  ocr: "Read from the picture (scan or photo)",
  none: "No writing could be read from this file",
};

/**
 * Add a document: upload the file, it's read (PDFs, scans and phone photos), the form is filled in,
 * and every field is checked against what's written on the document. Nothing is saved until "Save" is pressed.
 * `mine` = a staff member adding their own document (saved for the office to confirm).
 */
export function AddDocument({ onClose, preset, mine }: { onClose: () => void; preset?: { clientId?: string; staffId?: string }; mine?: boolean }) {
  const types = useGet<DocType[]>(["doc-types"], "/document-types");
  const clients = useGet<Client[]>(["clients"], mine ? null : "/clients");
  const staff = useGet<Staff[]>(["staff"], mine ? null : "/staff");
  const fileRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [intake, setIntake] = useState<Intake | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    personKind: (preset?.staffId || mine ? "STAFF" : "CLIENT") as "CLIENT" | "STAFF",
    clientId: preset?.clientId ?? "",
    staffId: preset?.staffId ?? "",
    typeId: "",
    issueDate: "",
    expiryDate: "",
    oneDriveUrl: "",
    fileName: "",
    notes: "",
  });
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const payload = () => ({
    intakeId: intake?.intakeId ?? null,
    typeId: form.typeId || null,
    clientId: form.personKind === "CLIENT" ? form.clientId || null : null,
    staffId: form.personKind === "STAFF" ? form.staffId || null : null,
    issueDate: form.issueDate || null,
    expiryDate: form.expiryDate || null,
  });

  const read = async (file: File) => {
    setReading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await api.upload<Intake>("/documents/intake", fd);
      setIntake(r);
      setCheck(r.check);
      setForm((f) => ({
        ...f,
        personKind: mine ? "STAFF" : r.fields.staffId ? "STAFF" : r.fields.clientId ? "CLIENT" : (r.suggestion.personKind ?? f.personKind),
        clientId: preset?.clientId ?? r.fields.clientId ?? f.clientId,
        staffId: preset?.staffId ?? r.fields.staffId ?? f.staffId,
        typeId: r.fields.typeId ?? f.typeId,
        issueDate: r.fields.issueDate ?? "",
        expiryDate: r.fields.expiryDate ?? "",
        oneDriveUrl: r.oneDriveUrl ?? f.oneDriveUrl,
        fileName: r.fileName,
      }));
    } catch (e) {
      setError((e as Error).message);
    }
    setReading(false);
  };

  // Check again whenever a field changes, against what was read from the document.
  const key = JSON.stringify(payload());
  useEffect(() => {
    if (!form.typeId && !intake) {
      setCheck(null);
      return;
    }
    const t = setTimeout(async () => {
      setChecking(true);
      try {
        setCheck(await api.post<CheckResult>("/documents/check", payload()));
      } catch {
        /* the check is advice; saving still works */
      }
      setChecking(false);
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const save = useAction(
    () =>
      api.post(mine ? "/documents/mine" : "/documents", {
        ...payload(),
        oneDriveUrl: form.oneDriveUrl || null,
        fileName: form.fileName || null,
        notes: form.notes || null,
        readByAi: !!intake,
        aiConfidence: intake?.suggestion.confidence ?? null,
      }),
    {
      invalidate: [["documents"], ["dashboard"], ["client"], ["staff-one"], ["my-docs"]],
      success: mine ? "Sent to the office to confirm" : "Document saved",
      onSuccess: onClose,
    },
  );

  const kindTypes = (types.data ?? []).filter((t) => t.active && t.appliesTo === form.personKind);
  const failed = check?.failed ?? 0;
  const ready = !!form.typeId && (form.personKind === "CLIENT" ? !!form.clientId : mine || !!form.staffId);

  return (
    <Modal
      title="Add a document"
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className={`btn ${failed ? "danger" : "primary"}`} disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : failed ? "Save anyway" : "Save document"}
          </button>
        </>
      }
    >
      <div
        className={`dropzone ${over ? "over" : ""}`}
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void read(f); }}
        role="button"
        tabIndex={0}
      >
        <Upload size={20} style={{ marginBottom: 6 }} />
        <div>{reading ? "Reading the document… scans and photos take a few seconds" : intake ? `${intake.fileName} · drop another file to replace it` : "Drop the file here, or click to choose it"}</div>
        <div className="small">PDF, scan or phone photo. It's read, the form below is filled in, and every detail is checked against the document.</div>
        <input ref={fileRef} id="doc-file" type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.tif,.tiff,.txt" capture={undefined} onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} />
      </div>

      {error && <Callout tone="crit">{error}</Callout>}
      {intake && (
        <div className="small muted row" style={{ gap: 6 }}>
          <Sparkles size={14} />
          {METHOD[intake.read.method]}
          {intake.read.method === "ocr" && intake.read.confidence != null && ` · ${Math.round(intake.read.confidence * 100)}% clear`}
          {intake.oneDriveUrl && <> · saved to OneDrive as <b>{intake.fileName}</b></>}
        </div>
      )}

      <div className="form-grid">
        {!mine && !preset && (
          <Field label="Belongs to">
            <select id="doc-kind" className="select" value={form.personKind} onChange={(e) => set("personKind", e.target.value)}>
              <option value="CLIENT">A client</option>
              <option value="STAFF">A staff member</option>
            </select>
          </Field>
        )}
        {!mine && form.personKind === "CLIENT" && (
          <Field label="Client">
            <select id="doc-client" className="select" value={form.clientId} onChange={(e) => set("clientId", e.target.value)} disabled={!!preset?.clientId}>
              <option value="">Choose a client</option>
              {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.firstName} {c.lastName}</option>)}
            </select>
          </Field>
        )}
        {!mine && form.personKind === "STAFF" && (
          <Field label="Staff member">
            <select id="doc-staff" className="select" value={form.staffId} onChange={(e) => set("staffId", e.target.value)} disabled={!!preset?.staffId}>
              <option value="">Choose a staff member</option>
              {staff.data?.map((s) => <option key={s.id} value={s.id}>{personName(s)}</option>)}
            </select>
          </Field>
        )}
        <Field label="Document type">
          <select id="doc-type" className="select" value={form.typeId} onChange={(e) => set("typeId", e.target.value)}>
            <option value="">Choose a type</option>
            {kindTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Issue date"><input id="doc-issue" className="input" type="date" value={form.issueDate} onChange={(e) => set("issueDate", e.target.value)} /></Field>
        <Field label="Expiry date" hint="Leave empty if it doesn't expire, or if it's worked out from the issue date."><input id="doc-expiry" className="input" type="date" value={form.expiryDate} onChange={(e) => set("expiryDate", e.target.value)} /></Field>
        {!mine && <Field label="OneDrive link" full><input id="doc-link" className="input" placeholder="https://…sharepoint.com/…" value={form.oneDriveUrl} onChange={(e) => set("oneDriveUrl", e.target.value)} /></Field>}
        <Field label="Notes" full><input id="doc-notes" className="input" value={form.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </div>

      {check && (
        <section className={`check-panel ${check.status === "passed" ? "ok" : failed ? "crit" : "warn"}`}>
          <div className="row" style={{ gap: 6, marginBottom: 6 }}>
            <ShieldCheck size={16} />
            <b>
              {check.status === "passed"
                ? "Everything matches the document"
                : failed
                  ? `${failed === 1 ? "1 thing doesn't" : `${failed} things don't`} match. Fix ${failed === 1 ? "it" : "them"}, or save anyway and it'll be flagged for a second look.`
                  : "Mostly right. Have a quick look at the warnings."}
            </b>
            {checking && <span className="small muted">checking…</span>}
          </div>
          <CheckList result={check} />
        </section>
      )}
    </Modal>
  );
}

export function EditDocument({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const [f, setF] = useState({ issueDate: doc.issueDate ?? "", expiryDate: doc.expiryDate ?? "", oneDriveUrl: doc.oneDriveUrl ?? "", notes: doc.notes ?? "" });
  const save = useAction(() => api.patch(`/documents/${doc.id}`, { issueDate: f.issueDate || null, expiryDate: f.expiryDate || null, oneDriveUrl: f.oneDriveUrl || null, notes: f.notes || null }), {
    invalidate: [["documents"], ["dashboard"], ["client"], ["staff-one"]],
    success: "Saved",
    onSuccess: onClose,
  });
  const del = useAction(() => api.del(`/documents/${doc.id}`), { invalidate: [["documents"], ["dashboard"], ["client"], ["staff-one"]], success: "Document removed", onSuccess: onClose });
  const verify = useAction(() => api.post(`/documents/${doc.id}/verify`), { invalidate: [["documents"], ["client"], ["staff-one"]], success: "Marked as checked", onSuccess: onClose });
  return (
    <Modal
      title={doc.type.name}
      onClose={onClose}
      footer={
        <>
          <ConfirmButton label="Remove" confirmLabel="Remove document" danger className="btn danger" onConfirm={() => del.mutate()} />
          <div className="grow" />
          {!doc.verifiedAt && <button className="btn" onClick={() => verify.mutate()}>Mark as checked</button>}
          <button className="btn primary" onClick={() => save.mutate()}>Save</button>
        </>
      }
    >
      {!doc.verifiedAt && <Callout tone="warn">This document hasn't been confirmed by the office yet. Open the file, compare, then press "Mark as checked".</Callout>}
      {doc.checks && doc.checks.length > 0 && (
        <section className={`check-panel ${doc.checkStatus === "passed" ? "ok" : "warn"}`}>
          <div className="row" style={{ gap: 6, marginBottom: 6 }}><ShieldCheck size={16} /><b>{doc.checkStatus === "passed" ? "Everything matched the document" : "Some details need a look"}</b></div>
          <CheckList result={{ checks: doc.checks, status: doc.checkStatus ?? "needs_review", failed: 0, warnings: 0 }} />
        </section>
      )}
      <div className="form-grid">
        <Field label="Issue date"><input id="ed-issue" className="input" type="date" value={f.issueDate} onChange={(e) => setF({ ...f, issueDate: e.target.value })} /></Field>
        <Field label="Expiry date"><input id="ed-expiry" className="input" type="date" value={f.expiryDate} onChange={(e) => setF({ ...f, expiryDate: e.target.value })} /></Field>
        <Field label="OneDrive link" full><input id="ed-link" className="input" value={f.oneDriveUrl} onChange={(e) => setF({ ...f, oneDriveUrl: e.target.value })} /></Field>
        <Field label="Notes" full><input id="ed-notes" className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

/** A person's documents, most urgent first. */
export function DocList({ docs, showOwner, canEdit }: { docs: Doc[]; showOwner?: boolean; canEdit?: boolean }) {
  const [editing, setEditing] = useState<Doc | null>(null);
  const [showRenewed, setShowRenewed] = useState(false);
  const visible = docs.filter((d) => showRenewed || d.status !== "RENEWED").sort((a, b) => (a.daysLeft ?? 99999) - (b.daysLeft ?? 99999));
  const renewed = docs.filter((d) => d.status === "RENEWED").length;
  return (
    <>
      <div className="list">
        {!visible.length && <Empty>No documents yet.</Empty>}
        {visible.map((d) => (
          <div key={d.id} className="list-row" style={{ ["--cols" as string]: showOwner ? "minmax(0,1.4fr) minmax(0,1fr) 150px auto auto" : "minmax(0,1.4fr) 150px auto auto" }}>
            <span className="cell">
              <div className="title">{d.type.name}</div>
              <div className="sub">
                {d.effectiveExpiry ? `Expires ${fmtDay(d.effectiveExpiry)}` : d.issueDate ? `Issued ${fmtDay(d.issueDate)}` : "No dates"}
                {!d.verifiedAt && " · not confirmed yet"}
                {d.readByAi && " · read automatically"}
              </div>
            </span>
            {showOwner && (
              <span className="cell hide-sm">
                {d.staff ? <Link to={`/staff/${d.staff.id}`}>{personName(d.staff)}</Link> : d.client ? <Link to={`/clients/${d.client.id}`}>{d.client.code}</Link> : null}
              </span>
            )}
            <span className="small muted hide-sm num">{daysLabel(d.daysLeft)}</span>
            <span className="row" style={{ gap: 4 }}>
              {d.checkStatus === "needs_review" && <span className="pill warn" title="Some details didn't match the document">Check</span>}
              <DocPill status={d.status} />
            </span>
            <span className="row" style={{ gap: 2 }}>
              {d.oneDriveUrl && <a className="btn ghost icon sm" href={d.oneDriveUrl} target="_blank" rel="noreferrer" aria-label="Open in OneDrive"><ExternalLink /></a>}
              {canEdit && <button className="btn ghost icon sm" onClick={() => setEditing(d)} aria-label="Edit"><Pencil /></button>}
            </span>
          </div>
        ))}
      </div>
      {renewed > 0 && (
        <div style={{ padding: "8px 16px" }}>
          <button className="btn ghost sm" onClick={() => setShowRenewed((s) => !s)}>{showRenewed ? "Hide" : "Show"} {renewed} older renewed cop{renewed === 1 ? "y" : "ies"}</button>
        </div>
      )}
      {editing && <EditDocument doc={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
