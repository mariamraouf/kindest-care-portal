import { useState } from "react";
import { Plus } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Empty, ErrorBox, Field, Modal, PageHead, StatusPill, Tabs } from "../components/ui";
import { fmtDay, fmtDateTime } from "../lib/format";
import type { Client, Person } from "../lib/types";

type Entry = { id: string; title: string; details: string | null; status: "TODO" | "ENTERED" | "VERIFIED"; dueDate: string | null; enteredAt: string | null; client: { id: string; code: string } | null; assignee: { id: string; name: string } | null };

export function IConnect() {
  const { me, can } = useAuth();
  const isEntry = me?.user.role === "DATA_ENTRY";
  const [status, setStatus] = useState<"open" | "all">("open");
  const q = useGet<Entry[]>(["iconnect", status], `/iconnect?status=${status}`);
  const [adding, setAdding] = useState(false);
  const set = useAction((v: { id: string; status: Entry["status"] }) => api.patch(`/iconnect/${v.id}`, { status: v.status }), { invalidate: [["iconnect"]], success: "Updated" });
  return (
    <div className="page">
      <PageHead
        title="iConnect entry"
        sub={isEntry ? "Your queue. Enter each item in iConnect exactly as shown, then mark it as entered. The office checks it after." : "iConnect is the state's system and the AI can't log in, so anything that has to go into it is queued here for the data entry person."}
        actions={!isEntry && can("iconnect.work") && <button className="btn primary" onClick={() => setAdding(true)}><Plus /> Add to the queue</button>}
      />
      <Tabs value={status} onChange={setStatus} items={[{ value: "open", label: "To do" }, { value: "all", label: "All" }]} />
      {q.error && <ErrorBox error={q.error} />}
      <section className="panel">
        <div className="list">
          {q.data?.length === 0 && <Empty>The queue is empty.</Empty>}
          {q.data?.map((e) => (
            <div key={e.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto auto" }}>
              <span className="cell">
                <div className="title">{e.title}</div>
                <div className="sub">{[e.client?.code, e.dueDate && `due ${fmtDay(e.dueDate)}`, e.assignee?.name, e.enteredAt && `entered ${fmtDateTime(e.enteredAt)}`].filter(Boolean).join(" · ")}</div>
                {e.details && <div className="sub pre" style={{ whiteSpace: "pre-wrap" }}>{e.details}</div>}
              </span>
              <StatusPill status={e.status} />
              <span className="row" style={{ gap: 4 }}>
                {e.status === "TODO" && <button className="btn sm" onClick={() => set.mutate({ id: e.id, status: "ENTERED" })}>Mark entered</button>}
                {e.status === "ENTERED" && !isEntry && <button className="btn sm primary" onClick={() => set.mutate({ id: e.id, status: "VERIFIED" })}>Checked in iConnect</button>}
              </span>
            </div>
          ))}
        </div>
      </section>
      {adding && <NewEntry onClose={() => setAdding(false)} />}
    </div>
  );
}

function NewEntry({ onClose }: { onClose: () => void }) {
  const clients = useGet<Client[]>(["clients"], "/clients");
  const people = useGet<Person[]>(["people"], "/people/assignable");
  const [f, setF] = useState({ title: "", details: "", clientId: "", dueDate: "", assigneeId: "" });
  const save = useAction(() => api.post("/iconnect", { ...f, clientId: f.clientId || null, dueDate: f.dueDate || null, assigneeId: f.assigneeId || null, details: f.details || null }), { invalidate: [["iconnect"]], success: "Added to the queue", onSuccess: onClose });
  return (
    <Modal title="Add to the iConnect queue" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.title.trim()} onClick={() => save.mutate()}>Add</button></>}>
      <Field label="What needs entering"><input id="ic-title" className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Details" hint="Use client codes. Anything the data entry person needs to enter it correctly."><textarea id="ic-details" className="textarea" value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></Field>
      <div className="form-grid">
        <Field label="Client"><select id="ic-client" className="select" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })}><option value="">None</option>{clients.data?.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}</select></Field>
        <Field label="Due date"><input id="ic-due" className="input" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="Assigned to" full><select id="ic-who" className="select" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}><option value="">Unassigned</option>{people.data?.filter((p) => p.role === "DATA_ENTRY" || p.role !== "STAFF").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      </div>
    </Modal>
  );
}

type QAItem = { id: string; kind: string; title: string; dueDate: string; status: "TODO" | "IN_PROGRESS" | "DONE"; findings: string | null; assignee: { id: string; name: string } | null };

export function QA() {
  const { can } = useAuth();
  const [status, setStatus] = useState<"open" | "all">("open");
  const q = useGet<QAItem[]>(["qa", status], `/qa?status=${status}`);
  const [open, setOpen] = useState<QAItem | null>(null);
  return (
    <div className="page">
      <PageHead title="QA reviews" sub="A random sample each month, a full file review and trend report each quarter, and every SOP reviewed once a year. They're created on the 1st of the month." />
      <Tabs value={status} onChange={setStatus} items={[{ value: "open", label: "To do" }, { value: "all", label: "All" }]} />
      {q.error && <ErrorBox error={q.error} />}
      <section className="panel">
        <div className="list">
          {q.data?.length === 0 && <Empty>No reviews due.</Empty>}
          {q.data?.map((r) => (
            <button key={r.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) 140px auto" }} onClick={() => setOpen(r)}>
              <span className="cell"><div className="title">{r.title}</div><div className="sub">{r.findings ? r.findings.slice(0, 120) : "No findings yet"}</div></span>
              <span className="small muted hide-sm">Due {fmtDay(r.dueDate)}</span>
              <StatusPill status={r.status} />
            </button>
          ))}
        </div>
      </section>
      {open && <QAForm item={open} canEdit={can("qa.write")} onClose={() => setOpen(null)} />}
    </div>
  );
}

function QAForm({ item, canEdit, onClose }: { item: QAItem; canEdit: boolean; onClose: () => void }) {
  const [f, setF] = useState({ status: item.status, findings: item.findings ?? "" });
  const save = useAction(() => api.patch(`/qa/${item.id}`, { ...f, findings: f.findings || null }), { invalidate: [["qa"]], success: "Saved", onSuccess: onClose });
  return (
    <Modal title={item.title} onClose={onClose} footer={canEdit && <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => save.mutate()}>Save</button></>}>
      <Field label="Status"><select id="qa-status" className="select" disabled={!canEdit} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as QAItem["status"] })}><option value="TODO">To do</option><option value="IN_PROGRESS">In progress</option><option value="DONE">Done</option></select></Field>
      <Field label="Findings and corrective actions"><textarea id="qa-findings" className="textarea" style={{ minHeight: 200 }} disabled={!canEdit} value={f.findings} onChange={(e) => setF({ ...f, findings: e.target.value })} /></Field>
    </Modal>
  );
}
