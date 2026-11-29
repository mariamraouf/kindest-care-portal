import { useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Home, CheckSquare, MessageSquare, MailCheck, Users, UserRound, FileText, Building2, Siren, ClipboardCheck,
  FileSignature, ShieldCheck, Database, Settings, Bell, Menu, LogOut, KeyRound, UserCircle2, PenLine,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../lib/auth";
import { api, useGet } from "../lib/hooks";
import { Popover } from "./ui";
import { fromNow, initials } from "../lib/format";

type Counts = { documents: { expired: number; urgent: number }; incidents: unknown[]; emailsAwaiting: number; openCorrections: number };

function Item({ to, icon, label, count, quiet, onClick }: { to: string; icon: ReactNode; label: string; count?: number; quiet?: boolean; onClick?: () => void }) {
  return (
    <NavLink to={to} end={to === "/"} className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`} onClick={onClick}>
      {icon}
      <span>{label}</span>
      {!!count && <span className={`nav-count ${quiet ? "quiet" : ""}`}>{count}</span>}
    </NavLink>
  );
}

type Notification = { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string };

function Notifications() {
  const { me, refresh } = useAuth();
  const nav = useNavigate();
  const q = useGet<Notification[]>(["notifications"], "/notifications", { refetchInterval: 60_000 });
  const open = async (n: Notification, close: () => void) => {
    if (!n.readAt) await api.post(`/notifications/${n.id}/read`);
    q.refetch();
    refresh();
    close();
    if (n.link) nav(n.link);
  };
  return (
    <Popover
      trigger={(_o, toggle) => (
        <button className="btn ghost icon" onClick={toggle} aria-label="Notifications" style={{ position: "relative" }}>
          <Bell />
          {!!me?.unread && <span className="nav-count" style={{ position: "absolute", top: 0, right: -2, fontSize: 10 }}>{me.unread}</span>}
        </button>
      )}
    >
      {(close) => (
        <div>
          <div className="panel-head">
            <h2>Notifications</h2>
            <button className="btn ghost sm" onClick={async () => { await api.post("/notifications/read-all"); q.refetch(); refresh(); }}>Mark all read</button>
          </div>
          <div style={{ maxHeight: 420, overflowY: "auto" }}>
            {!q.data?.length && <div className="panel-empty">You're all caught up.</div>}
            {q.data?.map((n) => (
              <button key={n.id} className="list-row" onClick={() => open(n, close)} style={{ ["--cols" as string]: "8px minmax(0,1fr)" }}>
                <span style={{ width: 8, height: 8, borderRadius: 4, background: n.readAt ? "transparent" : "var(--accent)" }} />
                <span className="cell">
                  <div className="title" style={{ whiteSpace: "normal" }}>{n.title}</div>
                  {n.body && <div className="sub" style={{ whiteSpace: "normal" }}>{n.body}</div>}
                  <div className="sub">{fromNow(n.createdAt)}</div>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Popover>
  );
}

function AccountMenu() {
  const { me } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  if (!me) return null;
  return (
    <Popover
      className="menu"
      trigger={(_o, toggle) => (
        <button className="btn ghost" onClick={toggle} aria-label="Account">
          <span className="avatar" style={{ width: 26, height: 26, fontSize: 11 }}>{initials(me.user.name)}</span>
          <span className="hide-sm">{me.user.name}</span>
        </button>
      )}
    >
      {(close) => (
        <div>
          <div style={{ padding: "8px 10px" }}>
            <div style={{ fontWeight: 600 }}>{me.user.name}</div>
            <div className="small muted">{me.user.roleLabel} · {me.user.email}</div>
          </div>
          <button onClick={() => { close(); nav("/account"); }}><KeyRound size={15} /> Password and two-step login</button>
          <button onClick={async () => { close(); await api.post("/auth/logout"); qc.clear(); window.location.href = "/login"; }}><LogOut size={15} /> Sign out</button>
        </div>
      )}
    </Popover>
  );
}

export function Layout() {
  const { me, can } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const counts = useGet<Counts>(["dashboard"], can("dashboard") ? "/dashboard" : null, { refetchInterval: 120_000 });
  const c = counts.data;
  const close = () => setOpen(false);
  const isChat = loc.pathname.startsWith("/chat");
  const isStaff = me?.user.role === "STAFF";

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? "open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">K</div>
          <div>
            <div className="brand-name">{me?.agency ?? "Kindest Care"}</div>
            <div className="brand-sub">Operations portal</div>
          </div>
        </div>
        <nav className="stack tight" style={{ gap: 2 }}>
          {can("dashboard") && <Item to="/" icon={<Home />} label="Home" onClick={close} />}
          {me?.user.staffId && <Item to="/me" icon={<UserCircle2 />} label="My work" onClick={close} />}
          <Item to="/tasks" icon={<CheckSquare />} label={can("tasks.all") ? "Tasks" : "My tasks"} onClick={close} />
          {me?.user.role !== "DATA_ENTRY" && <Item to="/chat" icon={<MessageSquare />} label="Chat" onClick={close} />}
          {can("emails.approve") && <Item to="/approvals" icon={<MailCheck />} label="Approvals" count={c?.emailsAwaiting} onClick={close} />}
          {isStaff && <Item to="/incidents/new" icon={<Siren />} label="Report an incident" onClick={close} />}

          {(can("clients.read") || can("staff.read") || can("documents.read") || can("rent.read")) && <div className="nav-section">Records</div>}
          {can("clients.read") && <Item to="/clients" icon={<Users />} label="Clients" onClick={close} />}
          {can("staff.read") && <Item to="/staff" icon={<UserRound />} label="Staff" onClick={close} />}
          {can("documents.read") && <Item to="/documents" icon={<FileText />} label="Documents" count={(c?.documents.expired ?? 0) + (c?.documents.urgent ?? 0)} onClick={close} />}
          {can("rent.read") && <Item to="/homes" icon={<Building2 />} label="Homes and rent" onClick={close} />}

          {(can("incidents.read") || can("logs.review") || can("forms.read") || can("qa.read") || can("iconnect.work")) && <div className="nav-section">Compliance</div>}
          {can("incidents.read") && <Item to="/incidents" icon={<Siren />} label="Incidents" count={c?.incidents.length} onClick={close} />}
          {can("logs.review") && <Item to="/log-review" icon={<ClipboardCheck />} label="Log review" count={c?.openCorrections} quiet onClick={close} />}
          {can("forms.read") && <Item to="/forms" icon={<FileSignature />} label="Plans and forms" onClick={close} />}
          {can("qa.read") && <Item to="/qa" icon={<ShieldCheck />} label="QA reviews" onClick={close} />}
          {can("iconnect.work") && <Item to="/iconnect" icon={<Database />} label="iConnect entry" onClick={close} />}
          {can("logs.submit") && !isStaff && <Item to="/logs/new" icon={<PenLine />} label="Add a service log" onClick={close} />}

          {(can("users.manage") || can("settings.manage") || can("audit.read")) && <div className="nav-section">Admin</div>}
          {(can("users.manage") || can("settings.manage") || can("audit.read")) && <Item to="/settings" icon={<Settings />} label="Settings" onClick={close} />}
        </nav>
      </aside>
      {open && <div className="overlay mobile-only" style={{ zIndex: 30, background: "rgba(15,23,42,.25)" }} onClick={close} />}
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon mobile-only" onClick={() => setOpen(true)} aria-label="Menu"><Menu /></button>
          <div className="grow" />
          <Notifications />
          <AccountMenu />
        </header>
        {me?.demo && <div className="demo-bar">Demo with made-up data. Don't enter real client or staff information here.</div>}
        <main className="content" style={isChat ? { overflow: "hidden" } : undefined}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
