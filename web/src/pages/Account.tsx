import { useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Callout, Field, PageHead, useToast } from "../components/ui";
import { NotifySettings } from "../components/NotifySettings";

export function Account() {
  const { me, refresh } = useAuth();
  const toast = useToast();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");

  return (
    <div className="page" style={{ maxWidth: 720 }}>
      <PageHead title="Password and notifications" />
      <NotifySettings />
      {me?.requireMfa && !me.user.mfaEnabled && <Callout tone="warn">Two-step login is required. Set it up below to keep using the portal.</Callout>}
      <section className="panel">
        <div className="panel-head"><h2>Two-step login</h2>{me?.user.mfaEnabled && <span className="pill ok">On</span>}</div>
        <div className="panel-body stack">
          <p className="ink2">Each time you sign in you'll also type a code from an authenticator app on your phone (Microsoft Authenticator or Google Authenticator). This keeps client information safe if a password is ever guessed.</p>
          {!setup && (
            <div>
              <button className="btn primary" onClick={async () => setSetup(await api.post("/auth/mfa/setup"))}>
                {me?.user.mfaEnabled ? "Set up on a new phone" : "Turn on two-step login"}
              </button>
            </div>
          )}
          {setup && (
            <div className="stack">
              <p>1. Scan this code with your authenticator app.</p>
              <img src={setup.qr} alt="QR code for your authenticator app" width={180} height={180} />
              <p className="small muted">Can't scan? Type this key into the app: <code>{setup.secret}</code></p>
              <Field label="2. Type the 6-digit code the app shows">
                <input id="mfa-code" className="input" style={{ maxWidth: 200 }} inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} />
              </Field>
              <div>
                <button
                  className="btn primary"
                  onClick={async () => {
                    try {
                      await api.post("/auth/mfa/enable", { code });
                      toast("Two-step login is on");
                      setSetup(null);
                      setCode("");
                      refresh();
                    } catch (e) {
                      toast((e as Error).message, true);
                    }
                  }}
                >
                  Turn on
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>Change password</h2></div>
        <form
          className="panel-body stack"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.post("/auth/password", { current: cur, next });
              toast("Password changed");
              setCur("");
              setNext("");
            } catch (err) {
              toast((err as Error).message, true);
            }
          }}
        >
          <Field label="Current password"><input id="pw-cur" className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
          <Field label="New password" hint="At least 12 characters, with letters and a number."><input id="pw-new" className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          <div><button className="btn primary" type="submit">Change password</button></div>
        </form>
      </section>
    </div>
  );
}
