import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Play, Check, RotateCcw } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Empty, ErrorBox, Field, PageHead, StatusPill, useToast } from "../components/ui";
import { fmtDay, personName, todayIso } from "../lib/format";
import { SERVICES, type Correction, type Staff } from "../lib/types";

type Review = { id: string; staffId: string; weekStart: string; status: string; logCount: number; summary: string | null; staff: Staff; corrections: Correction[] };

const monday = (d: string) => {
  const x = dayjs(d);
  return x.subtract((x.day() + 6) % 7, "day").format("YYYY-MM-DD");
};

export function LogReview() {
  const [params, setParams] = useSearchParams();
  const week = params.get("week") ?? monday(dayjs().subtract(7, "day").format("YYYY-MM-DD"));
  const q = useGet<{ week: string; reviews: Review[] }>(["reviews", week], `/reviews?week=${week}`);
  const inv = [["reviews", week], ["dashboard"]];
  const run = useAction(() => api.post("/reviews/run", { week }), { invalidate: inv, success: "Review finished" });
  const resolve = useAction((id: string) => api.post(`/corrections/${id}/resolve`), { invalidate: inv, success: "Marked as resolved" });
  const reopen = useAction((id: string) => api.post(`/corrections/${id}/reopen`), { invalidate: inv, success: "Sent back to the staff member" });
  const go = (n: number) => setParams({ week: dayjs(week).add(n, "week").format("YYYY-MM-DD") }, { replace: true });
  const reviews = q.data?.reviews ?? [];
  const withIssues = reviews.filter((r) => r.status === "CORRECTIONS").length;

  return (
    <div className="page">
      <PageHead
        title="Weekly log review"
        sub="Every Monday morning, last week's service logs are checked against each client's goals and Service Authorizations. Staff are told exactly what to fix. Logs with open corrections shouldn't be billed."
        actions={
          <>
            <div className="row">
              <button className="btn icon" aria-label="Previous week" onClick={() => go(-1)}><ChevronLeft /></button>
              <span style={{ fontWeight: 600, minWidth: 170, textAlign: "center" }}>Week of {fmtDay(week)}</span>
              <button className="btn icon" aria-label="Next week" onClick={() => go(1)}><ChevronRight /></button>
            </div>
            <button className="btn primary" onClick={() => run.mutate()} disabled={run.isPending}><Play /> {run.isPending ? "Checking…" : "Run the review now"}</button>
          </>
        }
      />
      {q.error && <ErrorBox error={q.error} />}
      <div className="stats">
        <div className="stat"><span className="label">Staff reviewed</span><span className="value">{reviews.length}</span></div>
        <div className="stat"><span className="label">All clean</span><span className="value">{reviews.filter((r) => r.status === "CLEAN" || r.status === "RESOLVED").length}</span></div>
        <div className={`stat ${withIssues ? "warn" : ""}`}><span className="label">With corrections</span><span className="value">{withIssues}</span></div>
        <div className="stat"><span className="label">Logs checked</span><span className="value">{reviews.reduce((s, r) => s + r.logCount, 0)}</span></div>
      </div>
      {!reviews.length && !q.isLoading && <section className="panel"><Empty>No review for this week yet. Press "Run the review now" to check it.</Empty></section>}
      {reviews.map((r) => (
        <section key={r.id} className="panel">
          <div className="panel-head">
            <h2><Link to={`/staff/${r.staff.id}`}>{personName(r.staff)}</Link></h2>
            <div className="row"><span className="small muted">{r.summary}</span><StatusPill status={r.status} /></div>
          </div>
          {r.corrections.length > 0 && (
            <div className="list">
              {r.corrections.map((c) => (
                <div key={c.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto auto" }}>
                  <span className="cell">
                    <div style={{ whiteSpace: "normal" }}>{c.issue}</div>
                    {c.serviceLog && <div className="sub" style={{ whiteSpace: "normal" }}>Note: "{c.serviceLog.notes}"</div>}
                    {c.staffReply && <div className="sub">Staff said: "{c.staffReply}"</div>}
                  </span>
                  <StatusPill status={c.status} />
                  <span className="row" style={{ gap: 4 }}>
                    {c.status !== "RESOLVED" && <button className="btn sm" onClick={() => resolve.mutate(c.id)}><Check /> Resolved</button>}
                    {c.status === "RESUBMITTED" && <button className="btn sm ghost" onClick={() => reopen.mutate(c.id)}><RotateCcw /> Not fixed</button>}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/** The service log form. Staff use it for themselves; the office can enter one for any staff member. */
export function ServiceLogForm({ onDone, forStaff }: { onDone?: () => void; forStaff?: boolean }) {
  const toast = useToast();
  const clients = useGet<{ id: string; code: string; firstName: string; services: string[] }[]>(["me-clients"], "/me/clients");
  const staff = useGet<Staff[]>(["staff"], forStaff ? "/staff" : null);
  const [f, setF] = useState({ staffId: "", clientId: "", serviceDate: todayIso(), service: "", timeIn: "09:00", timeOut: "13:00", inPerson: true, evv: "", evvReason: "", notes: "", followUp: "" });
  const needsEvv = /personal supports|respite/i.test(f.service);
  const client = clients.data?.find((c) => c.id === f.clientId);
  const services = client?.services.length ? client.services : SERVICES;
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post("/logs", { ...f, staffId: f.staffId || undefined, followUp: f.followUp || null, evv: needsEvv ? f.evv || null : null, evvReason: f.evvReason || null });
      toast("Service log saved");
      setF({ ...f, notes: "", followUp: "" });
      onDone?.();
    } catch (e) {
      toast((e as Error).message, true);
    }
    setBusy(false);
  };
  return (
    <div className="form-grid">
      {forStaff && (
        <Field label="Staff member" full>
          <select id="l-staff" className="select" value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })}>
            <option value="">Choose who delivered the service</option>
            {staff.data?.map((s) => <option key={s.id} value={s.id}>{personName(s)}</option>)}
          </select>
        </Field>
      )}
      <Field label="Client">
        <select id="l-client" className="select" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value, service: "" })}>
          <option value="">Choose the client</option>
          {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.firstName}</option>)}
        </select>
      </Field>
      <Field label="Service">
        <select id="l-service" className="select" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })}>
          <option value="">Choose the service</option>
          {services.map((s) => <option key={s}>{s}</option>)}
        </select>
      </Field>
      <Field label="Date"><input id="l-date" className="input" type="date" max={todayIso()} value={f.serviceDate} onChange={(e) => setF({ ...f, serviceDate: e.target.value })} /></Field>
      <div className="row" style={{ gap: 12 }}>
        <Field label="Time in"><input id="l-in" className="input" type="time" value={f.timeIn} onChange={(e) => setF({ ...f, timeIn: e.target.value })} /></Field>
        <Field label="Time out"><input id="l-out" className="input" type="time" value={f.timeOut} onChange={(e) => setF({ ...f, timeOut: e.target.value })} /></Field>
      </div>
      {needsEvv && (
        <Field label="EVV in iConnect" hint="Personal Supports and Respite must be started and ended in the iConnect EVV site with GPS on.">
          <select id="l-evv" className="select" value={f.evv} onChange={(e) => setF({ ...f, evv: e.target.value })}>
            <option value="">Choose one</option>
            <option value="gps">Started and ended in EVV with GPS</option>
            <option value="manual">Entered by hand (needs a reason)</option>
            <option value="exempt">Not required (live-in or licensed home)</option>
          </select>
        </Field>
      )}
      {needsEvv && f.evv === "manual" && (
        <Field label="Why was EVV entered by hand?"><input id="l-evv-reason" className="input" placeholder="e.g. no phone signal at the house" value={f.evvReason} onChange={(e) => setF({ ...f, evvReason: e.target.value })} /></Field>
      )}
      <Field label="What did you do, and how did it help with their goals?" hint="Be specific to today. Copied or very short notes get sent back." full>
        <textarea id="l-notes" className="textarea" style={{ minHeight: 120 }} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </Field>
      <Field label="Any health or safety follow-up needed?" full><input id="l-follow" className="input" value={f.followUp} onChange={(e) => setF({ ...f, followUp: e.target.value })} /></Field>
      <label className="check full"><input type="checkbox" checked={f.inPerson} onChange={(e) => setF({ ...f, inPerson: e.target.checked })} /> In person (untick for telehealth)</label>
      <div className="full"><button className="btn primary" disabled={busy || !f.clientId || !f.service || !f.notes.trim() || (forStaff && !f.staffId) || (needsEvv && (!f.evv || (f.evv === "manual" && !f.evvReason.trim())))} onClick={save}>{busy ? "Saving…" : "Save service log"}</button></div>
    </div>
  );
}

export function LogNew() {
  const nav = useNavigate();
  const { can } = useAuth();
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <PageHead title="Add a service log" sub="This copy is used for the weekly review. The log still has to go into iConnect for billing." />
      <section className="panel"><div className="panel-body"><ServiceLogForm forStaff={can("logs.review")} onDone={() => nav(can("logs.review") ? "/log-review" : "/me")} /></div></section>
    </div>
  );
}
