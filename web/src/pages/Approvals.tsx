import { useState } from "react";
import { Check, X, Pencil, RotateCcw } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { Empty, ErrorBox, Field, Modal, PageHead, StatusPill, Tabs } from "../components/ui";
import { fmtDateTime } from "../lib/format";
import type { Email } from "../lib/types";

const PURPOSE: Record<string, string> = {
  payee_reimbursement: "Rent and utilities to a payee",
  payee_follow_up: "Payment reminder to a payee",
  staff_reminder: "Document reminder to staff",
  correction_request: "Log corrections to staff",
  bill_request: "Bill request to a utility",
};

export function Approvals() {
  const [status, setStatus] = useState("AWAITING_APPROVAL");
  const q = useGet<Email[]>(["emails", status], `/emails?status=${status}`);
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<Email | null>(null);
  const inv = [["emails"], ["dashboard"], ["period"]];
  const approve = useAction((ids: string[]) => api.post<{ approved: number }>("/emails/approve", { ids }), { invalidate: inv, success: (o) => `${o.approved} approved and sending`, onSuccess: () => setSelected([]) });
  const cancel = useAction((id: string) => api.post(`/emails/${id}/cancel`), { invalidate: inv, success: "Email won't be sent" });
  const retry = useAction((id: string) => api.post(`/emails/${id}/retry`), { invalidate: inv, success: "Trying again" });
  const items = q.data ?? [];
  return (
    <div className="page">
      <PageHead title="Email approvals" sub="Emails that go outside the agency with amounts or client details wait here for your OK. Reminders to staff go out on their own." actions={status === "AWAITING_APPROVAL" && selected.length > 0 && <button className="btn primary" onClick={() => approve.mutate(selected)}><Check /> Approve {selected.length}</button>} />
      <Tabs value={status} onChange={(v) => { setStatus(v); setSelected([]); }} items={[{ value: "AWAITING_APPROVAL", label: "Waiting" }, { value: "SENT", label: "Sent" }, { value: "FAILED", label: "Failed" }]} />
      {q.error && <ErrorBox error={q.error} />}
      <section className="panel">
        <div className="list">
          {!items.length && <Empty>{status === "AWAITING_APPROVAL" ? "Nothing waiting for approval." : "Nothing here."}</Empty>}
          {items.map((e) => (
            <div key={e.id} className="list-row" style={{ ["--cols" as string]: status === "AWAITING_APPROVAL" ? "24px minmax(0,1fr) auto auto" : "minmax(0,1fr) auto auto" }}>
              {status === "AWAITING_APPROVAL" && <input type="checkbox" aria-label="Select" checked={selected.includes(e.id)} onChange={(x) => setSelected(x.target.checked ? [...selected, e.id] : selected.filter((s) => s !== e.id))} style={{ width: 16, height: 16, accentColor: "var(--accent)" }} />}
              <button className="cell" style={{ border: 0, background: "none", textAlign: "left", font: "inherit", cursor: "pointer", padding: 0 }} onClick={() => setOpen(e)}>
                <div className="title">{e.subject}</div>
                <div className="sub">To {e.to} · {PURPOSE[e.purpose] ?? e.purpose} · {fmtDateTime(e.sentAt ?? e.createdAt)}{e.error && ` · ${e.error}`}</div>
              </button>
              <StatusPill status={e.status} />
              <span className="row" style={{ gap: 4 }}>
                {status === "AWAITING_APPROVAL" && <><button className="btn sm ghost" onClick={() => setOpen(e)}><Pencil /> Read</button><button className="btn sm" onClick={() => approve.mutate([e.id])}><Check /> Approve</button><button className="btn sm ghost icon" aria-label="Don't send" onClick={() => cancel.mutate(e.id)}><X /></button></>}
                {status === "FAILED" && <button className="btn sm" onClick={() => retry.mutate(e.id)}><RotateCcw /> Try again</button>}
              </span>
            </div>
          ))}
        </div>
      </section>
      {open && <EmailView email={open} onClose={() => setOpen(null)} onApprove={() => { approve.mutate([open.id]); setOpen(null); }} />}
    </div>
  );
}

function EmailView({ email, onClose, onApprove }: { email: Email; onClose: () => void; onApprove: () => void }) {
  const editable = email.status === "AWAITING_APPROVAL";
  const [f, setF] = useState({ to: email.to, subject: email.subject, body: email.body });
  const save = useAction(() => api.patch(`/emails/${email.id}`, f), { invalidate: [["emails"]], success: "Saved" });
  const changed = f.to !== email.to || f.subject !== email.subject || f.body !== email.body;
  return (
    <Modal title="Email" size="lg" onClose={onClose} footer={editable ? <><button className="btn" disabled={!changed} onClick={() => save.mutate()}>Save changes</button><button className="btn primary" onClick={async () => { if (changed) await save.mutateAsync(); onApprove(); }}><Check /> Approve and send</button></> : undefined}>
      <Field label="To"><input id="em-to" className="input" value={f.to} disabled={!editable} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
      <Field label="Subject"><input id="em-sub" className="input" value={f.subject} disabled={!editable} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
      <Field label="Message"><textarea id="em-body" className="textarea" style={{ minHeight: 260 }} value={f.body} disabled={!editable} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
      {email.attachments.length > 0 && <div className="small">Attachments (sent as secure links): {email.attachments.map((a) => <a key={a.url} href={a.url} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>{a.name}</a>)}</div>}
    </Modal>
  );
}
