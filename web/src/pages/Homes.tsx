import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Plus, ExternalLink, Pencil, Trash2, Calculator } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Callout, Empty, ErrorBox, Field, Loading, Modal, PageHead, StatusPill } from "../components/ui";
import { fmtDay, fmtMonth, monthIso, usd } from "../lib/format";
import type { Client, Email, Home } from "../lib/types";

type Overview = { month: string; periods: { id: string; homeId: string; home: Home; utilities: string; owed: string; received: string; emailsAwaiting: number; outstanding: number; rentPaidAt: string | null; rentAmount: string; splitDoneAt: string | null; bills: unknown[] }[] };

function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="row">
      <button className="btn icon" aria-label="Previous month" onClick={() => onChange(dayjs(month).subtract(1, "month").format("YYYY-MM-DD"))}><ChevronLeft /></button>
      <span style={{ fontWeight: 600, minWidth: 130, textAlign: "center" }}>{fmtMonth(month)}</span>
      <button className="btn icon" aria-label="Next month" onClick={() => onChange(dayjs(month).add(1, "month").format("YYYY-MM-DD"))}><ChevronRight /></button>
    </div>
  );
}

export function HomesList() {
  const { can } = useAuth();
  const [month, setMonth] = useState(monthIso());
  const homes = useGet<Home[]>(["homes"], "/homes");
  const rent = useGet<Overview>(["rent", month], `/rent?month=${month}`);
  const [creating, setCreating] = useState(false);
  const byHome = new Map(rent.data?.periods.map((p) => [p.homeId, p]));
  return (
    <div className="page">
      <PageHead
        title="Homes and rent"
        sub="Each month: bills come in, each client's share is worked out, the payee emails wait for your OK, you pay rent on the portal, and reimbursements are tracked until they arrive."
        actions={<><MonthPicker month={month} onChange={setMonth} />{can("rent.write") && <button className="btn primary" onClick={() => setCreating(true)}><Plus /> Add a home</button>}</>}
      />
      {homes.error && <ErrorBox error={homes.error} />}
      <section className="panel">
        <div className="list-row list-head" style={{ ["--cols" as string]: "minmax(0,1.3fr) 110px 120px 150px 130px 120px" }}>
          <span>Home</span><span>Bills</span><span>Split</span><span>Payee emails</span><span>Reimbursed</span><span>Rent</span>
        </div>
        <div className="list">
          {homes.data?.length === 0 && <Empty>No homes yet.</Empty>}
          {homes.data?.filter((h) => h.active).map((h) => {
            const p = byHome.get(h.id);
            return (
              <Link key={h.id} to={`/homes/${h.id}?month=${month}`} className="list-row" style={{ ["--cols" as string]: "minmax(0,1.3fr) 110px 120px 150px 130px 120px" }}>
                <span className="cell"><div className="title">{h.name}</div><div className="sub">{h.address}</div></span>
                <span className="small hide-sm">{p ? `${p.bills.length} · ${usd(p.utilities)}` : "Not started"}</span>
                <span className="hide-sm">{p?.splitDoneAt ? <span className="pill ok">Done</span> : <span className="pill">To do</span>}</span>
                <span className="hide-sm">{p?.emailsAwaiting ? <span className="pill warn">{p.emailsAwaiting} to approve</span> : <span className="small muted">{p?.splitDoneAt ? "Sent" : ""}</span>}</span>
                <span className="small num hide-sm">{p ? `${usd(p.received)} of ${usd(p.owed)}` : ""}</span>
                <span>{p?.rentPaidAt ? <span className="pill ok">Paid</span> : <span className="pill warn">Not paid</span>}</span>
              </Link>
            );
          })}
        </div>
      </section>
      {creating && <HomeForm onClose={() => setCreating(false)} />}
    </div>
  );
}

type Period = {
  id: string; month: string; rentAmount: string; rentPaidAt: string | null; rentPaidRef: string | null; splitDoneAt: string | null;
  home: Home & { clients: Client[] };
  bills: { id: string; kind: string; provider: string | null; amount: string; fileUrl: string | null; receivedVia: string }[];
  shares: { id: string; clientId: string; client: Client; sharePct: string; rentPart: string; utilitiesPart: string; amount: string; email: Email | null; reimbursedAmount: string | null; reimbursedAt: string | null }[];
};

export function HomeMonth() {
  const { id } = useParams();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const month = params.get("month") ?? monthIso();
  const q = useGet<Period>(["period", id, month], `/homes/${id}/month/${month}`);
  const [bill, setBill] = useState({ kind: "ELECTRIC", provider: "", amount: "", fileUrl: "" });
  const [warnings, setWarnings] = useState<string[]>([]);
  const [paidRef, setPaidRef] = useState("");
  const [editing, setEditing] = useState(false);
  const inv = [["period", id, month], ["rent"], ["dashboard"], ["emails"]];
  const pid = q.data?.id;
  const addBill = useAction(() => api.post(`/rent/${pid}/bills`, { ...bill, provider: bill.provider || null, fileUrl: bill.fileUrl || null }), { invalidate: inv, success: "Bill added", onSuccess: () => setBill({ ...bill, provider: "", amount: "", fileUrl: "" }) });
  const delBill = useAction((billId: string) => api.del(`/rent/bills/${billId}`), { invalidate: inv, success: "Bill removed" });
  const split = useAction(() => api.post<{ warnings: string[] }>(`/rent/${pid}/split`), { invalidate: inv, success: "Split worked out. Payee emails are waiting for your approval.", onSuccess: (o) => setWarnings(o.warnings) });
  const approve = useAction((ids: string[]) => api.post("/emails/approve", { ids }), { invalidate: inv, success: "Approved. Emails are being sent." });
  const paid = useAction(() => api.post(`/rent/${pid}/paid`, { reference: paidRef || null }), { invalidate: inv, success: "Rent marked as paid" });
  const reimb = useAction((v: { id: string; amount: string }) => api.post(`/rent/shares/${v.id}/reimbursed`, { amount: v.amount }), { invalidate: inv, success: "Reimbursement recorded" });

  if (q.isLoading) return <Loading />;
  if (q.error) return <div className="page"><ErrorBox error={q.error} /></div>;
  const p = q.data!;
  const utilities = p.bills.reduce((s, b) => s + Number(b.amount), 0);
  const awaiting = p.shares.filter((s) => s.email?.status === "AWAITING_APPROVAL").map((s) => s.email!.id);
  const write = can("rent.write");

  return (
    <div className="page">
      <PageHead
        crumbs={<><Link to="/homes">Homes and rent</Link> / {p.home.name}</>}
        title={p.home.name}
        sub={p.home.address}
        actions={<><MonthPicker month={month} onChange={(m) => setParams({ month: m }, { replace: true })} />{write && <button className="btn" onClick={() => setEditing(true)}><Pencil /> Edit home</button>}</>}
      />

      <div className="stats">
        <div className="stat"><span className="label">Rent</span><span className="value">{usd(p.rentAmount)}</span></div>
        <div className="stat"><span className="label">Utilities</span><span className="value">{usd(utilities)}</span></div>
        <div className="stat"><span className="label">Agency's share</span><span className="value">{Number(p.home.agencySharePct)}%</span></div>
        <div className={`stat ${p.rentPaidAt ? "" : "warn"}`}><span className="label">Rent status</span><span className="value" style={{ fontSize: 18, marginTop: 6 }}>{p.rentPaidAt ? `Paid ${fmtDay(p.rentPaidAt)}` : "Not paid yet"}</span></div>
      </div>

      <div className="grid2" style={{ alignItems: "start" }}>
        <section className="panel">
          <div className="panel-head"><h2>1. Bills for {fmtMonth(p.month)}</h2></div>
          <div className="list">
            {!p.bills.length && <Empty>No bills yet. Bills emailed to the bills inbox are added here automatically.</Empty>}
            {p.bills.map((b) => (
              <div key={b.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto auto" }}>
                <span className="cell"><div className="title">{b.kind.charAt(0) + b.kind.slice(1).toLowerCase()}{b.provider ? ` · ${b.provider}` : ""}</div><div className="sub">{b.receivedVia === "email" ? "From email" : "Added by hand"}{b.fileUrl && <> · <a href={b.fileUrl} target="_blank" rel="noreferrer">view bill</a></>}</div></span>
                <span className="num" style={{ fontWeight: 600 }}>{usd(b.amount)}</span>
                {write && <button className="btn ghost icon sm" aria-label="Remove bill" onClick={() => delBill.mutate(b.id)}><Trash2 /></button>}
              </div>
            ))}
          </div>
          {write && (
            <div className="panel-body" style={{ borderTop: "1px solid var(--line)" }}>
              <div className="form-grid">
                <Field label="Utility">
                  <select id="b-kind" className="select" value={bill.kind} onChange={(e) => setBill({ ...bill, kind: e.target.value })}>
                    {["ELECTRIC", "WATER", "GAS", "INTERNET", "TRASH", "OTHER"].map((k) => <option key={k} value={k}>{k.charAt(0) + k.slice(1).toLowerCase()}</option>)}
                  </select>
                </Field>
                <Field label="Amount ($)"><input id="b-amount" className="input" type="number" step="0.01" value={bill.amount} onChange={(e) => setBill({ ...bill, amount: e.target.value })} /></Field>
                <Field label="Link to the bill in OneDrive" full><input id="b-file" className="input" value={bill.fileUrl} onChange={(e) => setBill({ ...bill, fileUrl: e.target.value })} /></Field>
              </div>
              <div style={{ marginTop: 10 }}><button className="btn" disabled={!bill.amount} onClick={() => addBill.mutate()}><Plus /> Add bill</button></div>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>2. Each client's share</h2>
            {write && <button className="btn sm primary" onClick={() => split.mutate()} disabled={split.isPending}><Calculator /> {p.splitDoneAt ? "Work it out again" : "Work out the split"}</button>}
          </div>
          {warnings.map((w) => <div key={w} style={{ padding: "8px 16px 0" }}><Callout tone="warn">{w}</Callout></div>)}
          <div className="list">
            {!p.shares.length && <Empty>Add the bills, then work out the split. Each client's share comes from the percentage on their profile.</Empty>}
            {p.shares.map((s) => (
              <div key={s.id} className="list-row" style={{ ["--cols" as string]: "minmax(0,1fr) auto" }}>
                <span className="cell">
                  <div className="title">{s.client.code} · {Number(s.sharePct)}%</div>
                  <div className="sub">Rent {usd(s.rentPart)} + utilities {usd(s.utilitiesPart)} · to {s.client.repPayeeName ?? "no payee"}</div>
                  <div className="row" style={{ marginTop: 4, gap: 6 }}>
                    {s.email ? <StatusPill status={s.email.status} /> : <span className="pill">No email</span>}
                    {s.reimbursedAt ? <span className="pill ok">Reimbursed {usd(s.reimbursedAmount)}</span> : s.email?.status === "SENT" ? <span className="pill warn">Waiting for payment</span> : null}
                  </div>
                </span>
                <span className="stack tight" style={{ justifyItems: "end" }}>
                  <span className="num" style={{ fontWeight: 650, fontSize: 15 }}>{usd(s.amount)}</span>
                  {write && !s.reimbursedAt && s.email?.status === "SENT" && <button className="btn sm" onClick={() => reimb.mutate({ id: s.id, amount: s.amount })}>Mark received</button>}
                </span>
              </div>
            ))}
          </div>
          {awaiting.length > 0 && can("emails.approve") && (
            <div className="panel-body row between" style={{ borderTop: "1px solid var(--line)" }}>
              <span className="small">{awaiting.length} payee email{awaiting.length === 1 ? "" : "s"} waiting. <Link to="/approvals">Read them first</Link></span>
              <button className="btn primary" onClick={() => approve.mutate(awaiting)}>Approve and send</button>
            </div>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head"><h2>3. Pay rent</h2>{p.rentPaidAt && <span className="pill ok">Paid {fmtDay(p.rentPaidAt)}{p.rentPaidRef ? ` · ${p.rentPaidRef}` : ""}</span>}</div>
        <div className="panel-body row wrap">
          <span className="grow">{usd(p.rentAmount)} to {p.home.landlordName ?? "the landlord"}. Pay on the portal, then mark it paid here.</span>
          {p.home.rentPortalUrl && <a className="btn" href={p.home.rentPortalUrl} target="_blank" rel="noreferrer"><ExternalLink /> Open the rent portal</a>}
          {write && !p.rentPaidAt && (
            <>
              <input id="paid-ref" className="input" style={{ width: 200 }} placeholder="Confirmation number" value={paidRef} onChange={(e) => setPaidRef(e.target.value)} />
              <button className="btn primary" onClick={() => paid.mutate()}>Mark as paid</button>
            </>
          )}
        </div>
      </section>
      {editing && <HomeForm home={p.home} onClose={() => setEditing(false)} />}
    </div>
  );
}

function HomeForm({ home, onClose }: { home?: Home; onClose: () => void }) {
  const [f, setF] = useState({
    name: home?.name ?? "", address: home?.address ?? "", landlordName: home?.landlordName ?? "", landlordEmail: home?.landlordEmail ?? "",
    rentPortalUrl: home?.rentPortalUrl ?? "", monthlyRent: home?.monthlyRent ?? "", agencySharePct: home ? String(Number(home.agencySharePct)) : "0",
    utilityAccounts: home?.utilityAccounts ?? [],
  });
  const s = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const setU = (i: number, patch: Record<string, unknown>) => setF({ ...f, utilityAccounts: f.utilityAccounts.map((u, j) => (j === i ? { ...u, ...patch } : u)) });
  const save = useAction(() => (home ? api.patch(`/homes/${home.id}`, f) : api.post("/homes", f)), { invalidate: [["homes"], ["period"], ["rent"]], success: "Saved", onSuccess: onClose });
  return (
    <Modal title={home ? `Edit ${home.name}` : "Add a home"} onClose={onClose} size="lg" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => save.mutate()}>Save</button></>}>
      <div className="form-grid">
        <Field label="Name"><input id="h-name" className="input" value={f.name} onChange={s("name")} /></Field>
        <Field label="Monthly rent ($)"><input id="h-rent" className="input" type="number" step="0.01" value={f.monthlyRent} onChange={s("monthlyRent")} /></Field>
        <Field label="Address" full><input id="h-addr" className="input" value={f.address} onChange={s("address")} /></Field>
        <Field label="Landlord"><input id="h-ll" className="input" value={f.landlordName} onChange={s("landlordName")} /></Field>
        <Field label="Landlord email"><input id="h-lle" className="input" value={f.landlordEmail} onChange={s("landlordEmail")} /></Field>
        <Field label="Rent portal link"><input id="h-portal" className="input" value={f.rentPortalUrl} onChange={s("rentPortalUrl")} /></Field>
        <Field label="Agency's own share (%)" hint="e.g. the live-in aide's third"><input id="h-share" className="input" type="number" step="0.01" value={f.agencySharePct} onChange={s("agencySharePct")} /></Field>
      </div>
      <h3>Utility accounts</h3>
      {f.utilityAccounts.map((u, i) => (
        <div key={i} className="form-grid" style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
          <Field label="Utility">
            <select className="select" value={u.kind} onChange={(e) => setU(i, { kind: e.target.value })}>
              {["ELECTRIC", "WATER", "GAS", "INTERNET", "TRASH", "OTHER"].map((k) => <option key={k} value={k}>{k.charAt(0) + k.slice(1).toLowerCase()}</option>)}
            </select>
          </Field>
          <Field label="Provider"><input className="input" value={u.provider} onChange={(e) => setU(i, { provider: e.target.value })} /></Field>
          <Field label="Account number" hint="Used to match emailed bills to this home"><input className="input" value={u.account ?? ""} onChange={(e) => setU(i, { account: e.target.value })} /></Field>
          <Field label="How bills arrive">
            <select className="select" value={u.billsByEmail ? "1" : "0"} onChange={(e) => setU(i, { billsByEmail: e.target.value === "1" })}>
              <option value="1">By email</option>
              <option value="0">Have to ask for them</option>
            </select>
          </Field>
          {!u.billsByEmail && <Field label="Email to request the bill from" hint="Leave empty if it has to be a phone call" full><input className="input" value={u.requestEmail ?? ""} onChange={(e) => setU(i, { requestEmail: e.target.value })} /></Field>}
          <div className="full"><button className="btn sm danger" onClick={() => setF({ ...f, utilityAccounts: f.utilityAccounts.filter((_, j) => j !== i) })}>Remove this account</button></div>
        </div>
      ))}
      <div><button className="btn sm" onClick={() => setF({ ...f, utilityAccounts: [...f.utilityAccounts, { kind: "ELECTRIC", provider: "", account: "", billsByEmail: true }] })}><Plus /> Add a utility account</button></div>
    </Modal>
  );
}
