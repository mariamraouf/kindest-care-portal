import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { DocPill, ErrorBox, Loading, PageHead, StatusPill, Empty } from "../components/ui";
import { NotifyPrompt } from "../components/NotifySettings";
import { countdown, daysLabel, fmtDay, fmtShort, personName, usd } from "../lib/format";
import type { Doc, Form, Incident, Task } from "../lib/types";

type Dash = {
  documents: { expired: number; urgent: number; expiring: number; valid: number; attention: Doc[] };
  incidents: Incident[];
  openCorrections: number;
  emailsAwaiting: number;
  forms: Form[];
  authorizations: { id: string; service: string; endDate: string; client: { id: string; code: string } }[];
  notCleared: { id: string; firstName: string; lastName: string }[];
  myTasks: Task[];
  unassignedTasks: Task[];
  rent: { outstandingShares: number; outstandingAmount: string };
};

export function Dashboard() {
  const { me } = useAuth();
  const q = useGet<Dash>(["dashboard"], "/dashboard", { refetchInterval: 60_000 });
  if (q.isLoading) return <Loading />;
  if (q.error) return <div className="page"><ErrorBox error={q.error} /></div>;
  const d = q.data!;
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="page">
      <PageHead title={`${hello}, ${me?.user.name.split(" ")[0]}`} sub="What needs you today, most urgent first." />
      <NotifyPrompt />

      {d.notCleared.length > 0 && (
        <div className="callout crit">
          <AlertTriangle />
          <div className="grow">
            <b>Not cleared to work:</b>{" "}
            {d.notCleared.map((s, i) => (
              <span key={s.id}>{i > 0 && ", "}<Link to={`/staff/${s.id}`}>{personName(s)}</Link></span>
            ))}
            . A required document has expired. Don't schedule them for that work until it's renewed.
          </div>
        </div>
      )}

      <div className="stats">
        <Link to="/incidents" className={`stat ${d.incidents.length ? "crit" : ""}`}>
          <span className="label">Open incidents</span>
          <span className="value">{d.incidents.length}</span>
        </Link>
        <Link to="/documents?status=attention" className={`stat ${d.documents.expired ? "crit" : d.documents.urgent ? "urgent" : ""}`}>
          <span className="label">Documents expired or urgent</span>
          <span className="value">{d.documents.expired + d.documents.urgent}</span>
        </Link>
        <Link to="/log-review" className={`stat ${d.openCorrections ? "warn" : ""}`}>
          <span className="label">Log corrections waiting</span>
          <span className="value">{d.openCorrections}</span>
        </Link>
        <Link to="/approvals" className={`stat ${d.emailsAwaiting ? "warn" : ""}`}>
          <span className="label">Emails to approve</span>
          <span className="value">{d.emailsAwaiting}</span>
        </Link>
      </div>

      {d.incidents.length > 0 && (
        <section className="panel">
          <div className="panel-head"><h2>Incidents waiting on you</h2><Link to="/incidents" className="small">All incidents</Link></div>
          <div className="list">
            {d.incidents.map((i) => {
              const due = i.status === "SENT_TO_APD" || i.status === "FOLLOW_UP" ? null : (i.oralDeadline && new Date(i.oralDeadline) > new Date(Date.now() - 864e5) ? i.oralDeadline : i.writtenDeadline);
              const cd = due ? countdown(due) : null;
              return (
                <Link key={i.id} to={`/incidents/${i.id}`} className="list-row" style={{ ["--cols" as string]: "auto minmax(0,1fr) auto auto" }}>
                  <StatusPill status={i.severity} />
                  <span className="cell">
                    <div className="title">{i.category}{i.client?.code ? ` · ${i.client.code}` : ""}</div>
                    <div className="sub">Reported by {i.reportedBy}</div>
                  </span>
                  <StatusPill status={i.status} />
                  {cd && <span className={`countdown small ${cd.overdue || cd.minutes < 120 ? "" : "muted"}`} style={{ color: cd.overdue || cd.minutes < 120 ? "var(--crit)" : undefined }}>{cd.text}</span>}
                </Link>
              );
            })}
          </div>
        </section>
      )}

      <div className="grid2">
        <section className="panel">
          <div className="panel-head"><h2>Documents to chase</h2><Link to="/documents?status=attention" className="small">See all</Link></div>
          <div style={{ padding: "12px 16px 4px" }}>
            <div className="ladder">
              <div style={{ background: "var(--crit-soft)", color: "var(--crit)" }}><b>{d.documents.expired}</b><span>Expired</span></div>
              <div style={{ background: "var(--urgent-soft)", color: "var(--urgent)" }}><b>{d.documents.urgent}</b><span>14 days or less</span></div>
              <div style={{ background: "var(--warn-soft)", color: "var(--warn)" }}><b>{d.documents.expiring}</b><span>40 days or less</span></div>
              <div style={{ background: "var(--ok-soft)", color: "var(--ok)" }}><b>{d.documents.valid}</b><span>Valid</span></div>
            </div>
          </div>
          <div className="list">
            {!d.documents.attention.length && <Empty>Nothing expiring in the next 40 days.</Empty>}
            {d.documents.attention.slice(0, 8).map((doc) => (
              <Link key={doc.id} to={doc.staffId ? `/staff/${doc.staffId}` : `/clients/${doc.clientId}`} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto" }}>
                <span className="cell">
                  <div className="title">{doc.type.name}</div>
                  <div className="sub">{doc.staff ? personName(doc.staff) : doc.client?.code} · {daysLabel(doc.daysLeft)}</div>
                </span>
                <DocPill status={doc.status} />
              </Link>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head"><h2>Your tasks</h2><Link to="/tasks" className="small">Open the board</Link></div>
          <div className="list">
            {!d.myTasks.length && !d.unassignedTasks.length && <Empty>No open tasks. Nice.</Empty>}
            {[...d.myTasks, ...d.unassignedTasks].slice(0, 9).map((t) => (
              <Link key={t.id} to={t.link ?? "/tasks"} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto" }}>
                <span className="cell">
                  <div className="title">{t.title}</div>
                  <div className="sub">{t.tag ?? "Task"}{t.dueDate ? ` · due ${fmtShort(t.dueDate)}` : ""}{!t.assigneeId ? " · unassigned" : ""}</div>
                </span>
                {t.priority !== "NORMAL" && <StatusPill status={t.priority} />}
              </Link>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head"><h2>Plans and forms coming due</h2><Link to="/forms" className="small">All forms</Link></div>
          <div className="list">
            {!d.forms.length && <Empty>No forms due in the next 30 days.</Empty>}
            {d.forms.map((f) => (
              <Link key={f.id} to={`/forms/${f.id}`} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto auto" }}>
                <span className="cell"><div className="title">{f.title}</div><div className="sub">Due {fmtDay(f.dueDate)}</div></span>
                <StatusPill status={f.status} />
                <ArrowRight size={15} className="muted" />
              </Link>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head"><h2>Money and authorizations</h2></div>
          <div className="list">
            <Link to="/homes" className="list-row">
              <span className="cell"><div className="title">Reimbursements outstanding</div><div className="sub">{d.rent.outstandingShares} payee{d.rent.outstandingShares === 1 ? "" : "s"} emailed and not paid yet</div></span>
              <span className="num" style={{ fontWeight: 600 }}>{usd(d.rent.outstandingAmount)}</span>
            </Link>
            {d.authorizations.map((a) => (
              <Link key={a.id} to={`/clients/${a.client.id}`} className="list-row">
                <span className="cell"><div className="title">SA ends {fmtDay(a.endDate)}</div><div className="sub">{a.client.code} · {a.service}</div></span>
                <span className="pill warn">Renew</span>
              </Link>
            ))}
            {!d.authorizations.length && <Empty>No Service Authorizations ending in the next 45 days.</Empty>}
          </div>
        </section>
      </div>
    </div>
  );
}
