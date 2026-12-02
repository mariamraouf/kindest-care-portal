import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Plus, Search, Pencil, Trash2 } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { ConfirmButton, Empty, ErrorBox, Field, Loading, Modal, PageHead, StatusPill, Tabs } from "../components/ui";
import { DocList, AddDocument } from "../components/DocumentsUI";
import { fmtDay, fmtDateTime } from "../lib/format";
import { SERVICES, type Authorization, type Client, type Doc, type Form, type Home, type Incident } from "../lib/types";

export function ClientsList() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const list = useGet<Client[]>(["clients", q], `/clients${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  return (
    <div className="page">
      <PageHead
        title="Clients"
        sub="Lists show client codes. Full names and Medicaid IDs are only on each client's own page."
        actions={can("clients.write") && <button className="btn primary" onClick={() => setCreating(true)}><Plus /> Add a client</button>}
      />
      <div className="search" style={{ maxWidth: 320 }}>
        <Search />
        <input id="client-search" className="input" placeholder="Search by code or name" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {list.error && <ErrorBox error={list.error} />}
      <section className="panel">
        <div className="list-row list-head" style={{ ["--cols" as string]: "90px minmax(0,1.2fr) minmax(0,1fr) 140px 130px" }}>
          <span>Code</span><span>Services</span><span>Home</span><span>Plan year ends</span><span>Documents</span>
        </div>
        <div className="list">
          {list.data?.length === 0 && <Empty>No clients match.</Empty>}
          {list.data?.map((c) => (
            <Link key={c.id} to={`/clients/${c.id}`} className="list-row" style={{ ["--cols" as string]: "90px minmax(0,1.2fr) minmax(0,1fr) 140px 130px" }}>
              <span className="title">{c.code}</span>
              <span className="cell sub" style={{ color: "var(--ink-2)" }}>{c.services.join(", ") || "No services yet"}</span>
              <span className="cell sub hide-sm">{c.home?.name ?? "Lives with family"}</span>
              <span className="small muted hide-sm">{fmtDay(c.supportPlanEnd)}</span>
              <span>{c.docsNeedingAttention ? <span className="pill urgent">{c.docsNeedingAttention} to chase</span> : <span className="pill ok">Up to date</span>}</span>
            </Link>
          ))}
        </div>
      </section>
      {creating && <ClientForm onClose={() => setCreating(false)} />}
    </div>
  );
}

type ClientFull = Client & { documents: Doc[]; authorizations: Authorization[]; forms: Form[]; incidents: Incident[] };

export function ClientDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const q = useGet<ClientFull>(["client", id], `/clients/${id}`);
  const [tab, setTab] = useState<"overview" | "documents" | "sas" | "forms" | "incidents">("overview");
  const [editing, setEditing] = useState(false);
  const [addingDoc, setAddingDoc] = useState(false);
  const [sa, setSa] = useState<Authorization | "new" | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error) return <div className="page"><ErrorBox error={q.error} /></div>;
  const c = q.data!;
  const attention = c.documents.filter((d) => ["EXPIRED", "URGENT", "EXPIRING"].includes(d.status)).length;

  return (
    <div className="page">
      <PageHead
        crumbs={<><Link to="/clients">Clients</Link> / {c.code}</>}
        title={`${c.firstName} ${c.lastName}`}
        sub={<>{c.code} · {c.services.join(", ") || "No services"}{!c.active && " · inactive"}</>}
        actions={can("clients.write") && <button className="btn" onClick={() => setEditing(true)}><Pencil /> Edit</button>}
      />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: "overview", label: "Overview" },
          { value: "documents", label: "Documents", count: attention || undefined },
          { value: "sas", label: "Service Authorizations", count: c.authorizations.length },
          { value: "forms", label: "Plans and forms", count: c.forms.length },
          { value: "incidents", label: "Incidents", count: c.incidents.length },
        ]}
      />

      {tab === "overview" && (
        <div className="grid2">
          <section className="panel">
            <div className="panel-head"><h2>Details</h2></div>
            <dl className="kv panel-body">
              <dt>Date of birth</dt><dd>{fmtDay(c.dateOfBirth) || "Not recorded"}</dd>
              <dt>Medicaid ID</dt><dd>{c.medicaidId ?? "Not recorded"}</dd>
              <dt>Home</dt><dd>{c.home ? <Link to={`/homes/${c.home.id}`}>{c.home.name}</Link> : "Lives with family"}</dd>
              <dt>Share of rent</dt><dd>{Number(c.rentSharePct) ? `${Number(c.rentSharePct)}%` : "None"}</dd>
              <dt>Support plan year</dt><dd>{c.supportPlanStart ? `${fmtDay(c.supportPlanStart)} to ${fmtDay(c.supportPlanEnd)}` : "Not recorded"}</dd>
              <dt>Support coordinator</dt><dd>{c.supportCoordinatorName ?? "Not recorded"}{c.supportCoordinatorEmail && <div className="small muted">{c.supportCoordinatorEmail}</div>}</dd>
              <dt>Rep payee</dt><dd>{c.repPayeeName ?? "None"}{c.repPayeeEmail && <div className="small muted">{c.repPayeeEmail}</div>}</dd>
              {c.notes && <><dt>Notes</dt><dd className="pre">{c.notes}</dd></>}
            </dl>
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Goals</h2></div>
            <div className="panel-body">
              {c.goals ? (
                <ol style={{ margin: 0, paddingLeft: 18 }} className="stack tight">
                  {c.goals.split(/;|\n/).map((g) => g.trim()).filter(Boolean).map((g) => <li key={g}>{g}</li>)}
                </ol>
              ) : <p className="muted">No goals recorded. Service logs are checked against these, so add them from the support plan.</p>}
            </div>
          </section>
        </div>
      )}

      {tab === "documents" && (
        <section className="panel">
          <div className="panel-head"><h2>Documents</h2>{can("documents.write") && <button className="btn sm primary" onClick={() => setAddingDoc(true)}><Plus /> Add</button>}</div>
          <DocList docs={c.documents} canEdit={can("documents.write")} />
        </section>
      )}

      {tab === "sas" && (
        <section className="panel">
          <div className="panel-head"><h2>Service Authorizations</h2>{can("authorizations.write") && <button className="btn sm primary" onClick={() => setSa("new")}><Plus /> Add</button>}</div>
          <div className="list">
            {!c.authorizations.length && <Empty>No Service Authorizations recorded. Nothing can be billed without one.</Empty>}
            {c.authorizations.map((a) => {
              const ended = a.endDate < new Date().toISOString().slice(0, 10);
              return (
                <div key={a.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto auto" }}>
                  <span className="cell">
                    <div className="title">{a.service}</div>
                    <div className="sub">{fmtDay(a.startDate)} to {fmtDay(a.endDate)}{a.units ? ` · ${a.units} units` : ""}{a.rate ? ` · $${a.rate}` : ""}</div>
                  </span>
                  <span className={`pill ${ended ? "" : a.iconnectStatus === "Approved" ? "ok" : "warn"}`}>{ended ? "Ended" : a.iconnectStatus}</span>
                  {can("authorizations.write") && <button className="btn ghost icon sm" aria-label="Edit" onClick={() => setSa(a)}><Pencil /></button>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {tab === "forms" && (
        <section className="panel">
          <div className="panel-head"><h2>Plans and forms</h2></div>
          <div className="list">
            {!c.forms.length && <Empty>No plans or forms yet. They appear here 30 days before they're due.</Empty>}
            {c.forms.map((f) => (
              <Link key={f.id} to={`/forms/${f.id}`} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto" }}>
                <span className="cell"><div className="title">{f.title}</div><div className="sub">Due {fmtDay(f.dueDate)}</div></span>
                <StatusPill status={f.status} />
              </Link>
            ))}
          </div>
        </section>
      )}

      {tab === "incidents" && (
        <section className="panel">
          <div className="panel-head"><h2>Incidents</h2></div>
          <div className="list">
            {!c.incidents.length && <Empty>No incidents.</Empty>}
            {c.incidents.map((i) => (
              <Link key={i.id} to={`/incidents/${i.id}`} className="list-row" style={{ ["--cols" as string]: "auto minmax(0,1fr) auto" }}>
                <StatusPill status={i.severity} />
                <span className="cell"><div className="title">{i.category}</div><div className="sub">{fmtDateTime(i.occurredAt)}</div></span>
                <StatusPill status={i.status} />
              </Link>
            ))}
          </div>
        </section>
      )}

      {editing && <ClientForm client={c} onClose={() => setEditing(false)} />}
      {addingDoc && <AddDocument preset={{ clientId: c.id }} onClose={() => setAddingDoc(false)} />}
      {sa && <SAForm clientId={c.id} sa={sa === "new" ? null : sa} onClose={() => setSa(null)} />}
    </div>
  );
}

function ClientForm({ client, onClose }: { client?: Client; onClose: () => void }) {
  const homes = useGet<Home[]>(["homes"], "/homes");
  const [f, setF] = useState({
    code: client?.code ?? "",
    firstName: client?.firstName ?? "",
    lastName: client?.lastName ?? "",
    dateOfBirth: client?.dateOfBirth ?? "",
    medicaidId: client?.medicaidId ?? "",
    services: client?.services ?? [],
    homeId: client?.homeId ?? "",
    rentSharePct: client ? String(Number(client.rentSharePct)) : "0",
    supportPlanStart: client?.supportPlanStart ?? "",
    supportPlanEnd: client?.supportPlanEnd ?? "",
    supportCoordinatorName: client?.supportCoordinatorName ?? "",
    supportCoordinatorEmail: client?.supportCoordinatorEmail ?? "",
    repPayeeName: client?.repPayeeName ?? "",
    repPayeeEmail: client?.repPayeeEmail ?? "",
    goals: client?.goals ?? "",
    notes: client?.notes ?? "",
    active: client?.active ?? true,
  });
  const s = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useAction(
    () => {
      const body = { ...f, homeId: f.homeId || null, rentSharePct: f.rentSharePct || "0" };
      return client ? api.patch(`/clients/${client.id}`, body) : api.post("/clients", body);
    },
    { invalidate: [["clients"], ["client"]], success: client ? "Client updated" : "Client added", onSuccess: onClose },
  );
  return (
    <Modal title={client ? `Edit ${client.code}` : "Add a client"} onClose={onClose} size="lg" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => save.mutate()} disabled={save.isPending}>Save</button></>}>
      <div className="form-grid">
        <Field label="Client code" hint="Initials and a number, e.g. JD01. Used in lists and file names."><input id="c-code" className="input" value={f.code} onChange={s("code")} /></Field>
        <Field label="Medicaid ID"><input id="c-mid" className="input" value={f.medicaidId} onChange={s("medicaidId")} /></Field>
        <Field label="First name"><input id="c-first" className="input" value={f.firstName} onChange={s("firstName")} /></Field>
        <Field label="Last name"><input id="c-last" className="input" value={f.lastName} onChange={s("lastName")} /></Field>
        <Field label="Date of birth"><input id="c-dob" className="input" type="date" value={f.dateOfBirth} onChange={s("dateOfBirth")} /></Field>
        <Field label="Home">
          <select id="c-home" className="select" value={f.homeId} onChange={s("homeId")}>
            <option value="">Lives with family</option>
            {homes.data?.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </Field>
        <Field label="Services" full>
          <div className="row wrap" style={{ gap: 14 }}>
            {SERVICES.map((sv) => (
              <label key={sv} className="check">
                <input type="checkbox" checked={f.services.includes(sv)} onChange={(e) => setF({ ...f, services: e.target.checked ? [...f.services, sv] : f.services.filter((x) => x !== sv) })} />
                {sv}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Support plan starts"><input id="c-ps" className="input" type="date" value={f.supportPlanStart} onChange={s("supportPlanStart")} /></Field>
        <Field label="Support plan ends"><input id="c-pe" className="input" type="date" value={f.supportPlanEnd} onChange={s("supportPlanEnd")} /></Field>
        <Field label="Support coordinator"><input id="c-wsc" className="input" value={f.supportCoordinatorName} onChange={s("supportCoordinatorName")} /></Field>
        <Field label="Support coordinator email"><input id="c-wsce" className="input" type="email" value={f.supportCoordinatorEmail} onChange={s("supportCoordinatorEmail")} /></Field>
        <Field label="Rep payee"><input id="c-rp" className="input" value={f.repPayeeName} onChange={s("repPayeeName")} /></Field>
        <Field label="Rep payee email"><input id="c-rpe" className="input" type="email" value={f.repPayeeEmail} onChange={s("repPayeeEmail")} /></Field>
        <Field label="Share of rent and utilities (%)"><input id="c-share" className="input" type="number" min="0" max="100" step="0.01" value={f.rentSharePct} onChange={s("rentSharePct")} /></Field>
        <Field label="Status">
          <select id="c-active" className="select" value={f.active ? "1" : "0"} onChange={(e) => setF({ ...f, active: e.target.value === "1" })}>
            <option value="1">Active</option>
            <option value="0">Inactive</option>
          </select>
        </Field>
        <Field label="Goals" hint="One per line, from the support plan. Service logs are checked against these." full><textarea id="c-goals" className="textarea" value={f.goals} onChange={s("goals")} /></Field>
        <Field label="Notes" full><textarea id="c-notes" className="textarea" value={f.notes} onChange={s("notes")} /></Field>
      </div>
    </Modal>
  );
}

function SAForm({ clientId, sa, onClose }: { clientId: string; sa: Authorization | null; onClose: () => void }) {
  const [f, setF] = useState({ service: sa?.service ?? SERVICES[0], startDate: sa?.startDate ?? "", endDate: sa?.endDate ?? "", units: sa?.units?.toString() ?? "", rate: sa?.rate ?? "", iconnectStatus: sa?.iconnectStatus ?? "Approved", rateCategory: sa?.rateCategory ?? "" });
  const body = () => ({ ...f, units: f.units ? Number(f.units) : null, rate: f.rate || null, rateCategory: f.rateCategory || null });
  const save = useAction(() => (sa ? api.patch(`/authorizations/${sa.id}`, body()) : api.post(`/clients/${clientId}/authorizations`, body())), {
    invalidate: [["client"], ["dashboard"]], success: "Saved", onSuccess: onClose,
  });
  const del = useAction(() => api.del(`/authorizations/${sa!.id}`), { invalidate: [["client"]], success: "Removed", onSuccess: onClose });
  return (
    <Modal title={sa ? "Edit Service Authorization" : "Add a Service Authorization"} onClose={onClose} footer={<>{sa && <ConfirmButton label={<><Trash2 size={15} /> Remove</>} confirmLabel="Remove SA" danger className="btn danger" onConfirm={() => del.mutate()} />}<div className="grow" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => save.mutate()}>Save</button></>}>
      <div className="form-grid">
        <Field label="Service" full>
          <select id="sa-service" className="select" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })}>
            {SERVICES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Start date"><input id="sa-start" className="input" type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
        <Field label="End date"><input id="sa-end" className="input" type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
        <Field label="Units"><input id="sa-units" className="input" type="number" value={f.units} onChange={(e) => setF({ ...f, units: e.target.value })} /></Field>
        <Field label="Rate ($)"><input id="sa-rate" className="input" type="number" step="0.01" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field>
        <Field label="Status in iConnect" hint="Only Approved can be scheduled or billed. Anything else puts the service on hold.">
          <select id="sa-status" className="select" value={f.iconnectStatus} onChange={(e) => setF({ ...f, iconnectStatus: e.target.value })}>
            {["Approved", "Pending", "On hold", "Needs correction", "Ended"].map((x) => <option key={x}>{x}</option>)}
          </select>
        </Field>
        <Field label="Rate category" hint="Check it matches the SA in iConnect.">
          <select id="sa-ratecat" className="select" value={f.rateCategory} onChange={(e) => setF({ ...f, rateCategory: e.target.value })}>
            <option value="">Choose</option>
            {["Agency, geographic", "Agency, non-geographic", "Agency, Monroe County", "Solo, geographic", "Solo, non-geographic", "Solo, Monroe County"].map((x) => <option key={x}>{x}</option>)}
          </select>
        </Field>
      </div>
    </Modal>
  );
}
