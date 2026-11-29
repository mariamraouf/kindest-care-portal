import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { Callout, Field } from "../components/ui";

export function Login() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState<{ demo: boolean; logins: { role: string; email: string }[]; password: string | null } | null>(null);
  useEffect(() => {
    api.get<typeof demo>("/auth/demo").then(setDemo).catch(() => setDemo(null));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (ticket) {
        await api.post("/auth/mfa", { ticket, code });
      } else {
        const r = await api.post<{ mfaRequired?: boolean; ticket?: string }>("/auth/login", { email, password });
        if (r.mfaRequired && r.ticket) {
          setTicket(r.ticket);
          setBusy(false);
          return;
        }
      }
      await qc.invalidateQueries({ queryKey: ["me"] });
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-mark">K</div>
          <div>
            <div className="brand-name">Kindest Care Services</div>
            <div className="brand-sub">Operations portal</div>
          </div>
        </div>
        <h1>{ticket ? "Enter your code" : "Sign in"}</h1>
        {error && <Callout tone="crit">{error}</Callout>}
        {!ticket ? (
          <>
            <Field label="Email">
              <input id="email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </Field>
            <Field label="Password">
              <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
          </>
        ) : (
          <Field label="6-digit code" hint="Open your authenticator app and type the code for Kindest Care Portal.">
            <input id="code" className="input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          </Field>
        )}
        <button className="btn primary" disabled={busy} type="submit" style={{ height: 36 }}>
          {busy ? "Signing in…" : ticket ? "Verify" : "Sign in"}
        </button>
        {demo?.demo && !ticket && (
          <div className="stack tight">
            <Callout tone="warn">This is a demo with made-up data. Pick a login to try it as that person.</Callout>
            <div className="demo-logins">
              {demo.logins.map((l) => (
                <button key={l.email} type="button" onClick={() => { setEmail(l.email); setPassword(demo.password ?? ""); }}>
                  <span>{l.role}</span><span className="muted">{l.email}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="small muted">This system holds protected health information. Use it only for your work at Kindest Care. Every view and change is logged.</p>
      </form>
    </div>
  );
}
