import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Plus, Pencil } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Callout, Empty, ErrorBox, Field, Loading, Modal, PageHead, StatusPill, Tabs } from "../components/ui";
import { DocList, AddDocument } from "../components/DocumentsUI";
import { fmtDay, fromNow, personName } from "../lib/format";
import type { Correction, Doc, ServiceLog, Staff } from "../lib/types";

export function StaffList() {
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const list = useGet<Staff[]>(["staff"], "/staff");
  return (
    <div className="page">
      <PageHead title="Staff" sub="Who's cleared to work, whose documents need chasing, and who has log corrections waiting." actions={can("staff.write") && <button className="btn primary" onClick={() => setCreating(true)}><Plus /> Add a staff member</button>} />
      {list.error && <ErrorBox error={list.error} />}
      <section className="panel">
        <div className="list-row list-head" style={{ ["--cols" as string]: "minmax(0,1.2fr) minmax(0,1fr) 140px 130px 130px" }}>
          <span>Name</span><span>Role</span><span>Cleared to work</span><span>Documents</span><span>Corrections</span>
        </div>
        <div className="list">
          {list.data?.map((s) => (
            <Link key={s.id} to={`/staff/${s.id}`} className="list-row" style={{ ["--cols" as string]: "minmax(0,1.2fr) minmax(0,1fr) 140px 130px 130px" }}>
              <span className="cell"><div className="title">{personName(s)}</div><div className="sub">{s.email}</div></span>
              <span className="sub hide-sm">{s.title}</span>
              <span>{s.cleared ? <span className="pill ok">Cleared</span> : <span className="pill crit">Not cleared</span>}</span>
              <span className="hide-sm">{s.docsNeedingAttention ? <span className="pill urgent">{s.docsNeedingAttention} to chase</span> : <span className="small muted">Up to date</span>}</span>
              <span className="hide-sm">{s.openCorrections ? <span className="pill warn">{s.openCorrections} open</span> : <span className="small muted">None</span>}</span>
            </Link>
          ))}
        </div>
      </section>
      {creating && <StaffForm onClose={() => setCreating(false)} />}
    </div>
  );
}

type StaffFull = Staff & { documents: Doc[]; corrections: Correction[]; serviceLogs: ServiceLog[] };

export function StaffDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const q = useGet<StaffFull>(["staff-one", id], `/staff/${id}`);
  const [tab, setTab] = useState<"documents" | "logs" | "details">("documents");
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  if (q.isLoading) return <Loading />;
  if (q.error) return <div className="page"><ErrorBox error={q.error} /></div>;
  const s = q.data!;
  const expiredBlocking = s.documents.filter((d) => d.status === "EXPIRED" && d.type.blocksWork);
  const open = s.corrections.filter((c) => c.status !== "RESOLVED");

  return (
    <div className="page">
      <PageHead
        crumbs={<><Link to="/staff">Staff</Link> / {personName(s)}</>}
        title={personName(s)}
        sub={<>{s.title}{s.hireDate && ` · hired ${fmtDay(s.hireDate)}`}</>}
        actions={<>{s.cleared ? <span className="pill ok">Cleared to work</span> : <span className="pill crit">Not cleared to work</span>}{can("staff.write") && <button className="btn" onClick={() => setEditing(true)}><Pencil /> Edit</button>}</>}
      />
      {!s.cleared && (
        <Callout tone="crit">
          Not cleared to work because {expiredBlocking.map((d) => d.type.name.toLowerCase()).join(" and ") || "a required document"} expired. Don't schedule {s.firstName} for that work until the renewed copy is in.
        </Callout>
      )}
      <Tabs value={tab} onChange={setTab} items={[
        { value: "documents", label: "Documents and training" },
        { value: "logs", label: "Service logs", count: open.length || undefined },
        { value: "details", label: "Details" },
      ]} />

      {tab === "documents" && (
        <section className="panel">
          <div className="panel-head"><h2>Documents and training</h2>{can("documents.write") && <button className="btn sm primary" onClick={() => setAdding(true)}><Plus /> Add</button>}</div>
          <DocList docs={s.documents} canEdit={can("documents.write")} />
        </section>
      )}

      {tab === "logs" && (
        <div className="grid2">
          <section className="panel">
            <div className="panel-head"><h2>Open corrections</h2></div>
            <div className="list">
              {!open.length && <Empty>No corrections waiting.</Empty>}
              {open.map((c) => (
                <div key={c.id} className="list-row">
                  <span className="cell"><div style={{ whiteSpace: "normal" }}>{c.issue}</div><div className="sub">{fromNow(c.createdAt)}{c.staffReply && ` · "${c.staffReply}"`}</div></span>
                  <StatusPill status={c.status} />
                </div>
              ))}
            </div>
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Recent service logs</h2></div>
            <div className="list">
              {!s.serviceLogs.length && <Empty>No logs yet.</Empty>}
              {s.serviceLogs.map((l) => (
                <div key={l.id} className="list-row">
                  <span className="cell"><div className="title">{fmtDay(l.serviceDate)} · {l.client?.code} · {l.service}</div><div className="sub">{l.timeIn} to {l.timeOut} · {l.notes}</div></span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "details" && (
        <section className="panel">
          <dl className="kv panel-body">
            <dt>Email</dt><dd>{s.email ?? "Not recorded"}</dd>
            <dt>Phone</dt><dd>{s.phone ?? "Not recorded"}</dd>
            <dt>Hire date</dt><dd>{fmtDay(s.hireDate) || "Not recorded"}</dd>
            <dt>Level 2 screening</dt><dd>{fmtDay(s.level2ScreenedOn) || "Not recorded"}</dd>
            <dt>Portal account</dt><dd>{s.user ? `${s.user.email}${s.user.lastLoginAt ? ` · last signed in ${fromNow(s.user.lastLoginAt)}` : " · hasn't signed in yet"}` : "No account yet. Create one in Settings, Users."}</dd>
            {s.notes && <><dt>Notes</dt><dd className="pre">{s.notes}</dd></>}
          </dl>
        </section>
      )}

      {editing && <StaffForm staff={s} onClose={() => setEditing(false)} />}
      {adding && <AddDocument preset={{ staffId: s.id }} onClose={() => setAdding(false)} />}
    </div>
  );
}

function StaffForm({ staff, onClose }: { staff?: Staff; onClose: () => void }) {
  const [f, setF] = useState({
    firstName: staff?.firstName ?? "", lastName: staff?.lastName ?? "", title: staff?.title ?? "Direct Care Provider",
    email: staff?.email ?? "", phone: staff?.phone ?? "", hireDate: staff?.hireDate ?? "", level2ScreenedOn: staff?.level2ScreenedOn ?? "",
    notes: staff?.notes ?? "", active: staff?.active ?? true,
  });
  const s = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useAction(() => (staff ? api.patch(`/staff/${staff.id}`, f) : api.post("/staff", f)), {
    invalidate: [["staff"], ["staff-one"]], success: staff ? "Saved" : "Staff member added", onSuccess: onClose,
  });
  return (
    <Modal title={staff ? `Edit ${personName(staff)}` : "Add a staff member"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => save.mutate()}>Save</button></>}>
      <div className="form-grid">
        <Field label="First name"><input id="s-first" className="input" value={f.firstName} onChange={s("firstName")} /></Field>
        <Field label="Last name"><input id="s-last" className="input" value={f.lastName} onChange={s("lastName")} /></Field>
        <Field label="Job title" full><input id="s-title" className="input" value={f.title} onChange={s("title")} /></Field>
        <Field label="Email" hint="Reminders go here."><input id="s-email" className="input" type="email" value={f.email} onChange={s("email")} /></Field>
        <Field label="Phone"><input id="s-phone" className="input" value={f.phone} onChange={s("phone")} /></Field>
        <Field label="Hire date"><input id="s-hire" className="input" type="date" value={f.hireDate} onChange={s("hireDate")} /></Field>
        <Field label="Level 2 screening date"><input id="s-l2" className="input" type="date" value={f.level2ScreenedOn} onChange={s("level2ScreenedOn")} /></Field>
        <Field label="Status" full>
          <select id="s-active" className="select" value={f.active ? "1" : "0"} onChange={(e) => setF({ ...f, active: e.target.value === "1" })}>
            <option value="1">Active</option>
            <option value="0">No longer working here</option>
          </select>
        </Field>
        <Field label="Notes" full><textarea id="s-notes" className="textarea" value={f.notes} onChange={s("notes")} /></Field>
      </div>
    </Modal>
  );
}
