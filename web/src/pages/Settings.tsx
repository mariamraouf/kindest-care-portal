import { useState } from "react";
import { Plus, Play, KeyRound, Pencil } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Callout, Empty, ErrorBox, Field, Modal, PageHead, Tabs } from "../components/ui";
import { fmtDateTime, fromNow, personName } from "../lib/format";
import type { DocType, Role, Staff } from "../lib/types";

type User = { id: string; email: string; name: string; role: Role; roleLabel: string; active: boolean; staffId: string | null; mfaEnabled: boolean; lastLoginAt: string | null };
const ROLES: [Role, string, string][] = [
  ["ADMIN", "Administrator", "Everything, including users and settings"],
  ["OFFICE_MANAGER", "Office Manager", "Clients, staff, documents, rent, incidents, tasks"],
  ["COMPLIANCE", "Compliance / QA", "Documents, incidents, log review, QA, audit log"],
  ["BILLING", "Billing", "Service Authorizations, rent, log review, iConnect"],
  ["SCHEDULER", "Scheduler", "Who's cleared to work, clients, staff"],
  ["STAFF", "Direct care staff", "Only their own documents, logs, corrections and the incident form"],
  ["DATA_ENTRY", "iConnect data entry", "Only the iConnect entry queue"],
];

export function Settings() {
  const { can } = useAuth();
  const tabs = [
    can("users.manage") && { value: "users", label: "Users" },
    can("settings.manage") && { value: "types", label: "Document types" },
    can("settings.manage") && { value: "system", label: "System" },
    can("audit.read") && { value: "audit", label: "Audit log" },
  ].filter(Boolean) as { value: string; label: string }[];
  const [tab, setTab] = useState(tabs[0]?.value ?? "users");
  return (
    <div className="page">
      <PageHead title="Settings" />
      <Tabs value={tab} onChange={setTab} items={tabs} />
      {tab === "users" && <Users />}
      {tab === "types" && <DocTypes />}
      {tab === "system" && <System />}
      {tab === "audit" && <Audit />}
    </div>
  );
}

function Users() {
  const q = useGet<User[]>(["users"], "/users");
  const staff = useGet<Staff[]>(["staff"], "/staff");
  const [editing, setEditing] = useState<User | "new" | null>(null);
  const [temp, setTemp] = useState<{ email: string; pw: string } | null>(null);
  const reset = useAction((u: User) => api.post<{ temporaryPassword: string }>(`/users/${u.id}/reset-password`).then((r) => ({ ...r, email: u.email })), { invalidate: [["users"]], onSuccess: (r) => setTemp({ email: r.email, pw: r.temporaryPassword }) });
  const resetMfa = useAction((id: string) => api.post(`/users/${id}/reset-mfa`), { invalidate: [["users"]], success: "Two-step login reset. They'll set it up again next time." });
  return (
    <>
      {temp && (
        <Callout tone="warn">
          Temporary password for <b>{temp.email}</b>: <code style={{ fontSize: 14 }}>{temp.pw}</code>. Give it to them in person or by phone, not by email. They should change it after signing in. <button className="btn sm ghost" onClick={() => setTemp(null)}>Done</button>
        </Callout>
      )}
      <section className="panel">
        <div className="panel-head"><h2>People who can sign in</h2><button className="btn sm primary" onClick={() => setEditing("new")}><Plus /> Add a user</button></div>
        {q.error && <ErrorBox error={q.error} />}
        <div className="list">
          {q.data?.map((u) => (
            <div key={u.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) 170px 130px auto" }}>
              <span className="cell"><div className="title">{u.name}{!u.active && <span className="muted"> (switched off)</span>}</div><div className="sub">{u.email} · {u.lastLoginAt ? `last in ${fromNow(u.lastLoginAt)}` : "never signed in"}</div></span>
              <span className="small hide-sm">{u.roleLabel}</span>
              <span className="hide-sm">{u.mfaEnabled ? <span className="pill ok">Two-step on</span> : <span className="pill warn">Two-step off</span>}</span>
              <span className="row" style={{ gap: 4 }}>
                <button className="btn sm ghost" onClick={() => setEditing(u)}><Pencil /> Edit</button>
                <button className="btn sm ghost" onClick={() => reset.mutate(u)}><KeyRound /> New password</button>
                {u.mfaEnabled && <button className="btn sm ghost" onClick={() => resetMfa.mutate(u.id)}>Reset two-step</button>}
              </span>
            </div>
          ))}
        </div>
      </section>
      {editing && <UserForm user={editing === "new" ? null : editing} staff={staff.data ?? []} onClose={() => setEditing(null)} onCreated={(email, pw) => setTemp({ email, pw })} />}
    </>
  );
}

function UserForm({ user, staff, onClose, onCreated }: { user: User | null; staff: Staff[]; onClose: () => void; onCreated: (email: string, pw: string) => void }) {
  const [f, setF] = useState({ name: user?.name ?? "", email: user?.email ?? "", role: user?.role ?? ("STAFF" as Role), staffId: user?.staffId ?? "", active: user?.active ?? true });
  const save = useAction(
    () => (user ? api.patch(`/users/${user.id}`, { name: f.name, role: f.role, active: f.active, staffId: f.staffId || null }) : api.post<{ temporaryPassword: string }>("/users", { name: f.name, email: f.email, role: f.role, staffId: f.staffId || null })),
    { invalidate: [["users"]], success: user ? "Saved" : "User added", onSuccess: (r) => { if (!user) onCreated(f.email, (r as { temporaryPassword: string }).temporaryPassword); onClose(); } },
  );
  return (
    <Modal title={user ? `Edit ${user.name}` : "Add a user"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => save.mutate()}>Save</button></>}>
      <Field label="Name"><input id="u-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      {!user && <Field label="Email"><input id="u-email" className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>}
      <Field label="Role">
        <select id="u-role" className="select" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
          {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      <p className="small muted">{ROLES.find((r) => r[0] === f.role)?.[2]}</p>
      <Field label="Linked staff record" hint="Needed for staff to see their own documents and submit logs.">
        <select id="u-staff" className="select" value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })}>
          <option value="">Not linked</option>
          {staff.map((s) => <option key={s.id} value={s.id}>{personName(s)}</option>)}
        </select>
      </Field>
      {user && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Can sign in</label>}
    </Modal>
  );
}

function DocTypes() {
  const q = useGet<DocType[]>(["doc-types"], "/document-types");
  const [editing, setEditing] = useState<DocType | "new" | null>(null);
  return (
    <section className="panel">
      <div className="panel-head"><h2>Document types and their reminder rules</h2><button className="btn sm primary" onClick={() => setEditing("new")}><Plus /> Add a type</button></div>
      <div className="list-row list-head" style={{ ["--cols" as string]: "70px minmax(0,1fr) 90px 130px 110px 130px auto" }}>
        <span>Code</span><span>Name</span><span>For</span><span>Usually valid</span><span>Needed by</span><span>Blocks work</span><span />
      </div>
      <div className="list">
        {q.data?.map((t) => (
          <div key={t.id} className="list-row" style={{ ["--cols" as string]: "70px minmax(0,1fr) 90px 130px 110px 130px auto" }}>
            <span className="tag">{t.code}</span>
            <span className="cell"><div className="title">{t.name}{!t.active && <span className="muted"> (off)</span>}</div>{t.rule && <div className="sub" style={{ whiteSpace: "normal" }}>{t.rule}</div>}</span>
            <span className="small hide-sm">{t.appliesTo === "STAFF" ? "Staff" : "Clients"}</span>
            <span className="small hide-sm">{t.validityMonths ? `${t.validityMonths} months` : "Uses expiry date"}</span>
            <span className="small hide-sm">{t.requiredWithinDays == null ? "When it applies" : t.requiredWithinDays === 0 ? "Before starting" : `${t.requiredWithinDays} days after hire`}</span>
            <span className="hide-sm">{t.blocksWork ? <span className="pill crit">Yes</span> : <span className="small muted">No</span>}</span>
            <button className="btn sm ghost icon" aria-label="Edit" onClick={() => setEditing(t)}><Pencil /></button>
          </div>
        ))}
      </div>
      {editing && <DocTypeForm type={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function DocTypeForm({ type, onClose }: { type: DocType | null; onClose: () => void }) {
  const [f, setF] = useState({ code: type?.code ?? "", name: type?.name ?? "", appliesTo: type?.appliesTo ?? "STAFF", validityMonths: type?.validityMonths?.toString() ?? "", reminderDays: String(type?.reminderDays ?? 40), urgentDays: String(type?.urgentDays ?? 14), blocksWork: type?.blocksWork ?? false, active: type?.active ?? true, requiredWithinDays: type?.requiredWithinDays?.toString() ?? "", rule: type?.rule ?? "" });
  const body = { ...f, validityMonths: f.validityMonths ? Number(f.validityMonths) : null, reminderDays: Number(f.reminderDays), urgentDays: Number(f.urgentDays), requiredWithinDays: f.requiredWithinDays === "" ? null : Number(f.requiredWithinDays), rule: f.rule || null };
  const save = useAction(() => (type ? api.patch(`/document-types/${type.id}`, body) : api.post("/document-types", body)), { invalidate: [["doc-types"]], success: "Saved", onSuccess: onClose });
  return (
    <Modal title={type ? type.name : "Add a document type"} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => save.mutate()}>Save</button></>}>
      <div className="form-grid">
        <Field label="Code" hint="Short, used in file names"><input id="dt-code" className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="For"><select id="dt-for" className="select" value={f.appliesTo} onChange={(e) => setF({ ...f, appliesTo: e.target.value as "STAFF" | "CLIENT" })}><option value="STAFF">Staff</option><option value="CLIENT">Clients</option></select></Field>
        <Field label="Name" full><input id="dt-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Usually valid for (months)" hint="Used when there's an issue date but no expiry date" full><input id="dt-valid" className="input" type="number" value={f.validityMonths} onChange={(e) => setF({ ...f, validityMonths: e.target.value })} /></Field>
        <Field label="First reminder (days before)"><input id="dt-rem" className="input" type="number" value={f.reminderDays} onChange={(e) => setF({ ...f, reminderDays: e.target.value })} /></Field>
        <Field label="Urgent (days before)"><input id="dt-urg" className="input" type="number" value={f.urgentDays} onChange={(e) => setF({ ...f, urgentDays: e.target.value })} /></Field>
        {f.appliesTo === "STAFF" && <Field label="Every staff member needs it within (days of hire)" hint="0 = before they start. Leave empty if it only applies to some staff." full><input id="dt-req" className="input" type="number" value={f.requiredWithinDays} onChange={(e) => setF({ ...f, requiredWithinDays: e.target.value })} /></Field>}
        <Field label="Rule to remember" full><input id="dt-rule" className="input" placeholder="e.g. Classroom only. Online-only cards don't count." value={f.rule} onChange={(e) => setF({ ...f, rule: e.target.value })} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={f.blocksWork} onChange={(e) => setF({ ...f, blocksWork: e.target.checked })} /> When it expires, the staff member isn't cleared to work</label>
      <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In use</label>
    </Modal>
  );
}

type SystemInfo = { ai: { provider: string; name: string }; email: { configured: boolean; from: string }; oneDrive: { configured: boolean }; inbound: { configured: boolean }; requireMfa: boolean; timezone: string; jobs: string[]; runs: { id: string; job: string; startedAt: string; finishedAt: string | null; result: Record<string, unknown> }[] };
const JOB_LABELS: Record<string, string> = { daily: "Daily checks (documents, SAs, forms, reimbursements)", monthly: "Monthly setup (rent periods, monthly tasks, QA)", weeklyReview: "Weekly log review", incidents: "Incident inbox and deadlines", emails: "Send approved emails" };

function TestEmail() {
  const { me } = useAuth();
  const [to, setTo] = useState(me?.user.email ?? "");
  const send = useAction(() => api.post("/admin/test-email", { to }), { success: `Sent. Check ${to}'s inbox (and junk folder).` });
  return (
    <div className="panel-body row fix" style={{ borderTop: "1px solid var(--line)" }}>
      <input id="test-email" className="input" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@agency.com" />
      <button className="btn" disabled={!to || send.isPending} onClick={() => send.mutate()}>{send.isPending ? "Sending…" : "Send a test email"}</button>
    </div>
  );
}

function System() {
  const q = useGet<SystemInfo>(["system"], "/admin/system");
  const run = useAction((name: string) => api.post(`/admin/jobs/${name}`), { invalidate: [["system"], ["dashboard"]], success: "Done" });
  const s = q.data;
  if (!s) return null;
  const Row = ({ label, ok, text }: { label: string; ok: boolean; text: string }) => (
    <div className="list-row"><span className="cell"><div className="title">{label}</div><div className="sub">{text}</div></span>{ok ? <span className="pill ok">Connected</span> : <span className="pill warn">Not set up</span>}</div>
  );
  return (
    <div className="grid2" style={{ alignItems: "start" }}>
      <section className="panel">
        <div className="panel-head"><h2>Connections</h2></div>
        <div className="list">
          <Row label="AI" ok={s.ai.provider === "http"} text={s.ai.provider === "http" ? "Connected to the AI provider covered by the BAA" : "Using the built-in rules. Nothing leaves the server."} />
          <Row label="Outgoing email" ok={s.email.configured} text={s.email.configured ? `Sending as ${s.email.from}` : "Emails are logged but not sent"} />
          <Row label="OneDrive" ok={s.oneDrive.configured} text={s.oneDrive.configured ? "Uploaded documents are saved and renamed in OneDrive" : "Paste OneDrive links by hand"} />
          <Row label="Incident and bills inboxes" ok={s.inbound.configured} text="Emails to these inboxes become incidents and bills" />
          <Row label="Two-step login required" ok={s.requireMfa} text={s.requireMfa ? "Everyone must use two-step login" : "Optional for now"} />
        </div>
        <TestEmail />
        <div className="panel-body small muted">Time zone: {s.timezone}. These are set by Mariam on the server.</div>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>Automatic jobs</h2></div>
        <div className="list">
          {s.jobs.map((j) => {
            const last = s.runs.find((r) => r.job === j);
            return (
              <div key={j} className="list-row">
                <span className="cell"><div className="title">{JOB_LABELS[j] ?? j}</div><div className="sub">{last ? `Last ran ${fromNow(last.startedAt)}` : "Hasn't run yet"}</div></span>
                <button className="btn sm" onClick={() => run.mutate(j)} disabled={run.isPending}><Play /> Run now</button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

type AuditRow = { id: string; action: string; entity: string; entityId: string | null; createdAt: string; ip: string | null; user: { id: string; name: string } | null; meta: Record<string, unknown> };

function Audit() {
  const [entity, setEntity] = useState("");
  const q = useGet<AuditRow[]>(["audit", entity], `/audit${entity ? `?entity=${entity}` : ""}`);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Who looked at or changed what</h2>
        <select id="au-entity" className="select" style={{ width: 200 }} value={entity} onChange={(e) => setEntity(e.target.value)}>
          <option value="">Everything</option>
          {["client", "staff", "document", "incident", "form", "service_log", "user", "email"].map((x) => <option key={x} value={x}>{x.replace("_", " ")}</option>)}
        </select>
      </div>
      <div className="list">
        {q.data?.length === 0 && <Empty>No activity yet.</Empty>}
        {q.data?.map((a) => (
          <div key={a.id} className="list-row" style={{ ["--cols" as string]: "160px minmax(0,1fr) 140px" }}>
            <span className="small muted num">{fmtDateTime(a.createdAt)}</span>
            <span className="cell"><b>{a.user?.name ?? "System"}</b> {a.action.replace(/_/g, " ")} {a.entity.replace(/_/g, " ")}</span>
            <span className="small muted hide-sm">{a.ip}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
