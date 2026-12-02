import { useState } from "react";
import { Link } from "react-router-dom";
import { Upload, Siren, Check } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Callout, DocPill, Empty, PageHead, StatusPill, Tabs } from "../components/ui";
import { AddDocument } from "../components/DocumentsUI";
import { NotifyPrompt } from "../components/NotifySettings";
import { ServiceLogForm } from "./Logs";
import { daysLabel, fmtDay, fmtShort } from "../lib/format";
import type { Correction, Doc, ServiceLog, Task } from "../lib/types";

/** The staff member's own page: documents, corrections, logs and tasks. */
export function MyWork() {
  const { me } = useAuth();
  const docs = useGet<Doc[]>(["my-docs"], "/documents/mine");
  const corrections = useGet<Correction[]>(["my-corrections"], "/corrections/mine");
  const logs = useGet<ServiceLog[]>(["my-logs"], "/logs/mine");
  const tasks = useGet<Task[]>(["tasks", "mine"], "/tasks?mine=1");
  const [tab, setTab] = useState<"todo" | "log" | "docs" | "history">("todo");
  const [uploading, setUploading] = useState(false);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const fixed = useAction((id: string) => api.post(`/corrections/${id}/fixed`, { reply: replies[id] || null }), { invalidate: [["my-corrections"]], success: "Thanks. The office will check it." });
  const doneTask = useAction((id: string) => api.patch(`/tasks/${id}`, { status: "DONE" }), { invalidate: [["tasks"]], success: "Done" });

  if (!me?.user.staffId) {
    return <div className="page"><Callout tone="warn">Your account isn't linked to a staff record yet. Ask the administrator to link it in Settings, Users.</Callout></div>;
  }
  const attention = (docs.data ?? []).filter((d) => ["EXPIRED", "URGENT", "EXPIRING"].includes(d.status));
  const openCorr = (corrections.data ?? []).filter((c) => c.status === "OPEN");
  const openTasks = (tasks.data ?? []).filter((t) => t.status !== "DONE");

  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <PageHead
        title={`Hi ${me.user.name.split(" ")[0]}`}
        sub="Your documents, the logs that need fixing, and your tasks."
        actions={<><button className="btn" onClick={() => setUploading(true)}><Upload /> Upload a document</button><Link to="/incidents/new" className="btn primary"><Siren /> Report an incident</Link></>}
      />
      <NotifyPrompt />
      <Tabs value={tab} onChange={setTab} items={[
        { value: "todo", label: "To do", count: attention.length + openCorr.length + openTasks.length },
        { value: "log", label: "Add a service log" },
        { value: "docs", label: "My documents" },
        { value: "history", label: "My recent logs" },
      ]} />

      {tab === "todo" && (
        <div className="stack loose">
          {openCorr.length > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Logs to fix</h2><span className="small muted">These can't be billed, and you can't be paid for them, until they're fixed.</span></div>
              <div className="list">
                {openCorr.map((c) => (
                  <div key={c.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr)" }}>
                    <div className="stack tight">
                      <div style={{ fontWeight: 550 }}>{c.issue}</div>
                      {c.serviceLog && <div className="small muted">Your note: "{c.serviceLog.notes}"</div>}
                      <div className="row fix">
                        <input className="input" placeholder="Optional: what you changed" value={replies[c.id] ?? ""} onChange={(e) => setReplies({ ...replies, [c.id]: e.target.value })} />
                        <button className="btn primary" onClick={() => fixed.mutate(c.id)}><Check /> I've fixed it in iConnect</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          {attention.length > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Documents to renew</h2><button className="btn sm primary" onClick={() => setUploading(true)}><Upload /> Upload</button></div>
              <div className="list">
                {attention.map((d) => (
                  <div key={d.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto" }}>
                    <span className="cell"><div className="title">{d.type.name}</div><div className="sub">{daysLabel(d.daysLeft)}{d.type.blocksWork && d.status === "EXPIRED" && " · you can't be scheduled for this work until it's renewed"}</div></span>
                    <DocPill status={d.status} />
                  </div>
                ))}
              </div>
            </section>
          )}
          <section className="panel">
            <div className="panel-head"><h2>My tasks</h2></div>
            <div className="list">
              {!openTasks.length && <Empty>No tasks.</Empty>}
              {openTasks.map((t) => (
                <div key={t.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto" }}>
                  <span className="cell"><div className="title">{t.title}</div>{t.dueDate && <div className="sub">Due {fmtShort(t.dueDate)}</div>}</span>
                  <button className="btn sm" onClick={() => doneTask.mutate(t.id)}><Check /> Done</button>
                </div>
              ))}
            </div>
          </section>
          {!openCorr.length && !attention.length && <Callout tone="ok">Your documents are up to date and you have no logs to fix.</Callout>}
        </div>
      )}

      {tab === "log" && (
        <section className="panel">
          <div className="panel-head"><h2>Add a service log</h2></div>
          <div className="panel-body stack">
            <Callout tone="info">Add your log here as well as in iConnect. It's checked each week so problems are caught before billing.</Callout>
            <ServiceLogForm onDone={() => setTab("history")} />
          </div>
        </section>
      )}

      {tab === "docs" && (
        <section className="panel">
          <div className="panel-head"><h2>My documents and training</h2><button className="btn sm primary" onClick={() => setUploading(true)}><Upload /> Upload</button></div>
          <div className="list">
            {!docs.data?.length && <Empty>No documents on file yet.</Empty>}
            {docs.data?.map((d) => (
              <div key={d.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto" }}>
                <span className="cell"><div className="title">{d.type.name}</div><div className="sub">{d.effectiveExpiry ? `Expires ${fmtDay(d.effectiveExpiry)}` : "No expiry"}{!d.verifiedAt && " · waiting for the office to check"}</div></span>
                <DocPill status={d.status} />
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "history" && (
        <section className="panel">
          <div className="panel-head"><h2>My recent logs</h2></div>
          <div className="list">
            {!logs.data?.length && <Empty>No logs yet.</Empty>}
            {logs.data?.map((l) => {
              const open = l.corrections?.some((c) => c.status === "OPEN");
              return (
                <div key={l.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto" }}>
                  <span className="cell"><div className="title">{fmtDay(l.serviceDate)} · {l.client?.code} · {l.service}</div><div className="sub">{l.timeIn} to {l.timeOut} · {l.notes}</div></span>
                  {open ? <StatusPill status="OPEN" /> : <span className="pill ok">OK</span>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {uploading && <AddDocument mine onClose={() => setUploading(false)} />}
    </div>
  );
}
