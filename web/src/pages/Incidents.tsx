import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Plus, Copy, Sparkles, Phone, Send } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Callout, Empty, ErrorBox, Field, Loading, PageHead, StatusPill, Tabs, useToast } from "../components/ui";
import { countdown, fmtDateTime, personName } from "../lib/format";
import type { Incident, Staff } from "../lib/types";

function useNow(ms = 30_000) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function Deadline({ label, at, done, now }: { label: string; at: string | null; done: boolean; now: Date }) {
  if (!at) return null;
  const cd = countdown(at, now);
  const tone = done ? "ok" : cd.overdue ? "crit" : cd.minutes < 120 ? "warn" : "info";
  return (
    <Callout tone={tone}>
      <b>{label}:</b> {done ? "done" : <>by {fmtDateTime(at)} · <span className="countdown">{cd.text}</span></>}
    </Callout>
  );
}

export function IncidentsList() {
  const { can } = useAuth();
  const [status, setStatus] = useState<"open" | "all">("open");
  const q = useGet<Incident[]>(["incidents", status], `/incidents?status=${status}`, { refetchInterval: 60_000 });
  const now = useNow();
  return (
    <div className="page">
      <PageHead
        title="Incidents"
        sub="Staff email incidents@ or use the form. A task is created straight away with the APD deadline: 1 hour for critical incidents, 1 business day for the written form."
        actions={can("incidents.report") && <Link to="/incidents/new" className="btn primary"><Plus /> Report an incident</Link>}
      />
      <Tabs value={status} onChange={setStatus} items={[{ value: "open", label: "Open" }, { value: "all", label: "All" }]} />
      {q.error && <ErrorBox error={q.error} />}
      <section className="panel">
        <div className="list">
          {q.data?.length === 0 && <Empty>No open incidents.</Empty>}
          {q.data?.map((i) => {
            const pending = !i.sentToApdAt;
            const due = pending ? (i.oralDeadline && new Date(i.oralDeadline) > now ? i.oralDeadline : i.writtenDeadline) : null;
            const cd = due ? countdown(due, now) : null;
            return (
              <Link key={i.id} to={`/incidents/${i.id}`} className="list-row" style={{ ["--cols" as string]: "100px minmax(0,1fr) auto 160px" }}>
                <StatusPill status={i.severity} />
                <span className="cell">
                  <div className="title">{i.category}{i.client?.code ? ` · ${i.client.code}` : ""}</div>
                  <div className="sub">{fmtDateTime(i.occurredAt)} · reported by {i.reportedBy}</div>
                </span>
                <StatusPill status={i.status} />
                <span className="small num hide-sm" style={{ color: cd && (cd.overdue || cd.minutes < 120) ? "var(--crit)" : "var(--muted)", fontWeight: cd ? 600 : 400 }}>
                  {cd ? cd.text : i.sentToApdAt ? `Sent ${fmtDateTime(i.sentToApdAt)}` : ""}
                </span>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function IncidentDetail() {
  const { id } = useParams();
  const toast = useToast();
  const now = useNow(15_000);
  const q = useGet<Incident>(["incident", id], `/incidents/${id}`);
  const [draft, setDraft] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [hotlineRef, setHotlineRef] = useState("");
  const inv = [["incident", id], ["incidents"], ["dashboard"]];
  const saveDraft = useAction(() => api.patch(`/incidents/${id}`, { draft, status: "IN_REVIEW" }), { invalidate: inv, success: "Draft saved" });
  const redraft = useAction(() => api.post(`/incidents/${id}/redraft`), { invalidate: inv, success: "Draft refreshed", onSuccess: () => setDraft(null) });
  const sent = useAction(() => api.post(`/incidents/${id}/sent`), { invalidate: inv, success: "Marked as sent to APD" });
  const wsc = useAction(() => api.post(`/incidents/${id}/wsc`), { invalidate: inv, success: "Marked as told" });
  const hotline = useAction(() => api.post(`/incidents/${id}/hotline`, { reference: hotlineRef || null }), { invalidate: inv, success: "Hotline call logged" });
  const follow = useAction(() => api.post(`/incidents/${id}/follow-up`, { note }), { invalidate: inv, success: "Note added", onSuccess: () => setNote("") });
  const close = useAction(() => api.patch(`/incidents/${id}`, { status: "CLOSED" }), { invalidate: inv, success: "Incident closed" });

  if (q.isLoading) return <Loading />;
  if (q.error) return <div className="page"><ErrorBox error={q.error} /></div>;
  const i = q.data!;
  const text = draft ?? i.draft ?? "";
  const needsHotline = i.severity === "CRITICAL" && /abuse|neglect|exploit|sexual/i.test(i.category);

  return (
    <div className="page">
      <PageHead
        crumbs={<><Link to="/incidents">Incidents</Link> / {i.category}</>}
        title={i.category}
        sub={<>{i.client ? <Link to={`/clients/${i.client.id}`}>{i.client.code}</Link> : "No client selected"} · happened {fmtDateTime(i.occurredAt)} · reported by {i.reportedBy}</>}
        actions={<><StatusPill status={i.severity} /><StatusPill status={i.status} /></>}
      />

      <div className="grid2">
        {i.severity === "CRITICAL" && <Deadline label="Oral report to the APD regional office" at={i.oralDeadline} done={!!i.sentToApdAt} now={now} />}
        <Deadline label="Written incident form to APD" at={i.writtenDeadline} done={!!i.sentToApdAt} now={now} />
      </div>
      {needsHotline && !i.hotlineCalled && (
        <Callout tone="crit">
          <b>Call the Florida Abuse Hotline now: 1-800-962-2873.</b> This is required by law in addition to the APD report, and must be made by a person straight away.
        </Callout>
      )}

      <div className="grid2" style={{ alignItems: "start" }}>
        <section className="panel">
          <div className="panel-head">
            <h2><Sparkles size={15} /> APD incident form</h2>
            <div className="row">
              <button className="btn sm ghost" onClick={() => { void navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Couldn't copy. Select the text and copy it instead.", true)); }}><Copy /> Copy</button>
              <button className="btn sm ghost" onClick={() => redraft.mutate()} disabled={redraft.isPending}>Redraft</button>
            </div>
          </div>
          <div className="panel-body stack">
            <p className="small muted">Drafted from the report. Check every line, fix anything that's wrong, then send it to the APD regional office.</p>
            <textarea id="inc-draft" className="textarea doc" value={text} onChange={(e) => setDraft(e.target.value)} />
            <div className="row wrap">
              <button className="btn" onClick={() => saveDraft.mutate()} disabled={draft === null}>Save changes</button>
              <div className="grow" />
              {!i.sentToApdAt ? (
                <button className="btn primary" onClick={() => sent.mutate()}><Send /> I've sent it to APD</button>
              ) : (
                <span className="pill ok">Sent to APD {fmtDateTime(i.sentToApdAt)}</span>
              )}
            </div>
          </div>
        </section>

        <div className="stack">
          <section className="panel">
            <div className="panel-head"><h2>What was reported</h2></div>
            <dl className="kv panel-body">
              <dt>Where</dt><dd>{i.location ?? "Not given"}</dd>
              <dt>Staff involved</dt><dd>{i.staff ? personName(i.staff as Staff) : "Not given"}</dd>
              <dt>Description</dt><dd className="pre">{i.description}</dd>
              <dt>Actions taken</dt><dd className="pre">{i.actionsTaken ?? "Not given"}</dd>
              <dt>Received</dt><dd>{fmtDateTime(i.receivedAt)}</dd>
            </dl>
          </section>

          <section className="panel">
            <div className="panel-head"><h2>Support coordinator</h2>{i.wscNotifiedAt && <span className="pill ok">Told</span>}</div>
            <div className="panel-body">
              {i.wscNotifiedAt ? <p>Told on {fmtDateTime(i.wscNotifiedAt)}.</p> : (
                <div className="row fix"><span className="small muted grow">Let the client's WSC know, with only what they need.</span><button className="btn" onClick={() => wsc.mutate()}>Mark as told</button></div>
              )}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head"><h2><Phone size={15} /> Abuse Hotline</h2>{i.hotlineCalled && <span className="pill ok">Called</span>}</div>
            <div className="panel-body stack">
              {i.hotlineCalled ? (
                <p>Called{i.hotlineRef ? `, reference ${i.hotlineRef}` : ""}.</p>
              ) : (
                <>
                  <p className="small muted">Log the call here once it's made: 1-800-962-2873.</p>
                  <div className="row">
                    <input id="hotline-ref" className="input" placeholder="Reference number (if given)" value={hotlineRef} onChange={(e) => setHotlineRef(e.target.value)} />
                    <button className="btn" onClick={() => hotline.mutate()}>Log the call</button>
                  </div>
                </>
              )}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head"><h2>Follow-up notes</h2>{i.status !== "CLOSED" && i.sentToApdAt && <button className="btn sm" onClick={() => close.mutate()}>Close incident</button>}</div>
            <div className="list">
              {!i.followUps.length && <Empty>No follow-up notes yet.</Empty>}
              {i.followUps.map((f) => (
                <div key={f.at} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr)" }}>
                  <span className="cell"><div className="pre">{f.note}</div><div className="sub">{f.by} · {fmtDateTime(f.at)}</div></span>
                </div>
              ))}
            </div>
            <div className="panel-body row" style={{ borderTop: "1px solid var(--line)" }}>
              <input id="follow-note" className="input" placeholder="e.g. Guardian notified at 3:10 PM" value={note} onChange={(e) => setNote(e.target.value)} />
              <button className="btn" disabled={!note.trim()} onClick={() => follow.mutate()}>Add</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export function IncidentNew() {
  const { me, can } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const isStaff = me?.user.role === "STAFF";
  const clients = useGet<{ id: string; code: string; firstName: string }[]>(["me-clients"], "/me/clients");
  const staff = useGet<Staff[]>(["staff"], !isStaff && can("staff.read") ? "/staff" : null);
  const cats = useGet<{ critical: string[]; reportable: string[] }>(["incident-cats"], "/incidents/categories");
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const [f, setF] = useState({ clientId: "", staffId: "", occurredAt: local, category: "", location: "", description: "", actionsTaken: "" });
  const [busy, setBusy] = useState(false);
  const critical = cats.data?.critical.includes(f.category);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ id: string; severity: string }>("/incidents", {
        clientId: f.clientId || null,
        staffId: f.staffId || null,
        occurredAt: new Date(f.occurredAt).toISOString(),
        category: f.category || undefined,
        severity: f.category ? (critical ? "CRITICAL" : "REPORTABLE") : undefined,
        location: f.location || null,
        description: f.description,
        actionsTaken: f.actionsTaken || null,
      });
      toast("Incident reported. The office has been told.");
      nav(isStaff ? "/me" : `/incidents/${r.id}`);
    } catch (e) {
      toast((e as Error).message, true);
    }
    setBusy(false);
  };

  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <PageHead title="Report an incident" sub="Fill this in as soon as everyone is safe. The office is told straight away and the APD form is drafted for them." />
      <Callout tone="crit">
        If anyone is in danger, call 911 first. If you suspect abuse, neglect or exploitation, you must also call the Florida Abuse Hotline yourself: <b>1-800-962-2873</b>.
      </Callout>
      <section className="panel">
        <div className="panel-body form-grid">
          <Field label="Client">
            <select id="i-client" className="select" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })}>
              <option value="">Choose the client</option>
              {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.firstName}</option>)}
            </select>
          </Field>
          <Field label="When did it happen?"><input id="i-when" className="input" type="datetime-local" value={f.occurredAt} onChange={(e) => setF({ ...f, occurredAt: e.target.value })} /></Field>
          <Field label="What kind of incident?" hint="Not sure? Leave it and describe what happened. It will be sorted for you.">
            <select id="i-cat" className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              <option value="">Not sure</option>
              <optgroup label="Critical (report within 1 hour)">{cats.data?.critical.map((c) => <option key={c}>{c}</option>)}</optgroup>
              <optgroup label="Reportable (within 1 business day)">{cats.data?.reportable.map((c) => <option key={c}>{c}</option>)}</optgroup>
            </select>
          </Field>
          <Field label="Where?"><input id="i-where" className="input" placeholder="e.g. Kitchen at the 22nd Ave home" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
          {!isStaff && (
            <Field label="Staff involved" full>
              <select id="i-staff" className="select" value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })}>
                <option value="">None or not known</option>
                {staff.data?.map((s) => <option key={s.id} value={s.id}>{personName(s)}</option>)}
              </select>
            </Field>
          )}
          <Field label="What happened?" hint="Describe it in your own words: what you saw, what was said, any injuries." full>
            <textarea id="i-desc" className="textarea" style={{ minHeight: 140 }} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </Field>
          <Field label="What did you do?" hint="First aid, who you called, how you kept everyone safe." full>
            <textarea id="i-actions" className="textarea" value={f.actionsTaken} onChange={(e) => setF({ ...f, actionsTaken: e.target.value })} />
          </Field>
        </div>
        <div className="modal-foot">
          {critical && <span className="pill crit" style={{ marginRight: "auto" }}>Critical: the office must call APD within 1 hour</span>}
          <button className="btn primary" disabled={busy || f.description.trim().length < 10} onClick={submit}>{busy ? "Sending…" : "Send report"}</button>
        </div>
      </section>
    </div>
  );
}
