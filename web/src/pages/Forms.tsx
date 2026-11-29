import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Plus, Sparkles, Copy, CheckCircle2 } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Callout, Empty, ErrorBox, Field, Loading, Modal, PageHead, StatusPill, Tabs, useToast } from "../components/ui";
import { fmtDay, fmtDateTime } from "../lib/format";
import type { Client, Form } from "../lib/types";

const KINDS: [string, string][] = [
  ["QUARTERLY_SUMMARY", "Quarterly Summary"],
  ["IMPLEMENTATION_PLAN", "Implementation Plan"],
  ["ANNUAL_MEDICAL", "Annual Medical Form"],
  ["HOUSING_SURVEY", "Housing Survey"],
  ["PERSON_CENTERED", "Person-Centered Questionnaire"],
  ["OTHER", "Other form"],
];

export function FormsList() {
  const { can } = useAuth();
  const [status, setStatus] = useState<"open" | "SIGNED" | "all">("open");
  const q = useGet<Form[]>(["forms", status], `/forms?status=${status}`);
  const [creating, setCreating] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="page">
      <PageHead
        title="Plans and forms"
        sub="Quarterly summaries and implementation plans appear here 30 days before they're due. Give a quick update, the form is drafted for you, then you review and sign."
        actions={can("forms.write") && <button className="btn primary" onClick={() => setCreating(true)}><Plus /> Start a form</button>}
      />
      <Tabs value={status} onChange={setStatus} items={[{ value: "open", label: "To do" }, { value: "SIGNED", label: "Signed" }, { value: "all", label: "All" }]} />
      {q.error && <ErrorBox error={q.error} />}
      <section className="panel">
        <div className="list">
          {q.data?.length === 0 && <Empty>Nothing here.</Empty>}
          {q.data?.map((f) => (
            <Link key={f.id} to={`/forms/${f.id}`} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) 150px auto" }}>
              <span className="cell"><div className="title">{f.title}</div><div className="sub">{f.client?.code}</div></span>
              <span className="small hide-sm" style={{ color: f.status !== "SIGNED" && f.dueDate < today ? "var(--crit)" : "var(--muted)" }}>Due {fmtDay(f.dueDate)}</span>
              <StatusPill status={f.status} />
            </Link>
          ))}
        </div>
      </section>
      {creating && <NewForm onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewForm({ onClose }: { onClose: () => void }) {
  const clients = useGet<Client[]>(["clients"], "/clients");
  const [f, setF] = useState({ clientId: "", kind: "QUARTERLY_SUMMARY", dueDate: "" });
  const save = useAction(() => api.post<Form>("/forms", f), { invalidate: [["forms"]], success: "Form started", onSuccess: (r) => { onClose(); window.location.assign(`/forms/${r.id}`); } });
  return (
    <Modal title="Start a form" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.clientId || !f.dueDate} onClick={() => save.mutate()}>Start</button></>}>
      <Field label="Client"><select id="nf-client" className="select" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })}><option value="">Choose a client</option>{clients.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.firstName} {c.lastName}</option>)}</select></Field>
      <Field label="Form"><select id="nf-kind" className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      <Field label="Due date"><input id="nf-due" className="input" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
    </Modal>
  );
}

export function FormDetail() {
  const { id } = useParams();
  const toast = useToast();
  const q = useGet<Form & { client: Client }>(["form", id], `/forms/${id}`);
  const [update, setUpdate] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [finalUrl, setFinalUrl] = useState("");
  const inv = [["form", id], ["forms"], ["dashboard"]];
  const saveUpdate = useAction(() => api.patch(`/forms/${id}`, { ownerUpdate: update }), { invalidate: inv });
  const makeDraft = useAction(async () => {
    if (update !== null) await api.patch(`/forms/${id}`, { ownerUpdate: update });
    return api.post(`/forms/${id}/draft`);
  }, { invalidate: inv, success: "Draft ready. Read it through before signing.", onSuccess: () => setDraft(null) });
  const saveDraft = useAction(() => api.patch(`/forms/${id}`, { draft, status: "IN_REVIEW" }), { invalidate: inv, success: "Saved" });
  const signed = useAction(() => api.post(`/forms/${id}/signed`, { finalUrl: finalUrl || null }), { invalidate: inv, success: "Marked as signed" });

  if (q.isLoading) return <Loading />;
  if (q.error) return <div className="page"><ErrorBox error={q.error} /></div>;
  const f = q.data!;
  const u = update ?? f.ownerUpdate ?? "";
  const d = draft ?? f.draft ?? "";

  return (
    <div className="page" style={{ maxWidth: 960 }}>
      <PageHead
        crumbs={<><Link to="/forms">Plans and forms</Link> / {f.client.code}</>}
        title={f.title}
        sub={<>Due {fmtDay(f.dueDate)} · <Link to={`/clients/${f.client.id}`}>{f.client.firstName} {f.client.lastName}</Link></>}
        actions={<StatusPill status={f.status} />}
      />
      {f.status === "SIGNED" && <Callout tone="ok">Signed {fmtDateTime(f.signedAt)}.{f.finalUrl && <> <a href={f.finalUrl} target="_blank" rel="noreferrer">Open the signed copy</a></>}</Callout>}

      <section className="panel">
        <div className="panel-head"><h2>1. Your update</h2></div>
        <div className="panel-body stack">
          <p className="small muted">A few lines in your own words: how the quarter went, health changes, appointments, anything new. The rest is filled in from {f.client.firstName}'s profile and service notes.</p>
          <textarea id="f-update" className="textarea" value={u} onChange={(e) => setUpdate(e.target.value)} onBlur={() => update !== null && saveUpdate.mutate()} placeholder="e.g. James is now cooking twice a week with fewer prompts. Saw his doctor on Oct 3, no changes. Dentist booked for Dec 12." />
          <div><button className="btn primary" onClick={() => makeDraft.mutate()} disabled={makeDraft.isPending || !u.trim()}><Sparkles /> {makeDraft.isPending ? "Drafting…" : f.draft ? "Draft it again" : "Draft the form"}</button></div>
        </div>
      </section>

      {f.draft && (
        <section className="panel">
          <div className="panel-head">
            <h2>2. Check the draft</h2>
            <button className="btn sm ghost" onClick={() => navigator.clipboard.writeText(d).then(() => toast("Copied"), () => toast("Couldn't copy. Select the text and copy it instead.", true))}><Copy /> Copy</button>
          </div>
          <div className="panel-body stack">
            <textarea id="f-draft" className="textarea doc" value={d} onChange={(e) => setDraft(e.target.value)} />
            <div><button className="btn" disabled={draft === null} onClick={() => saveDraft.mutate()}>Save changes</button></div>
          </div>
        </section>
      )}

      {f.draft && f.status !== "SIGNED" && (
        <section className="panel">
          <div className="panel-head"><h2>3. Sign and file</h2></div>
          <div className="panel-body stack">
            <p className="small muted">Put it into the agency's template, get it signed, save the signed copy to OneDrive, and paste the link here.</p>
            <div className="row wrap">
              <input id="f-final" className="input" style={{ maxWidth: 480 }} placeholder="Link to the signed copy in OneDrive" value={finalUrl} onChange={(e) => setFinalUrl(e.target.value)} />
              <button className="btn primary" onClick={() => signed.mutate()}><CheckCircle2 /> Mark as signed</button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
