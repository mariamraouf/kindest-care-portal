import { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";
import { api, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { currentSubscription, disablePush, enablePush, isInstalled, isIOS, pushSupported } from "../lib/push";
import { Callout, useToast } from "./ui";

function usePushState() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    void currentSubscription().then((s) => setOn(!!s)).catch(() => setOn(false));
  }, []);
  return [on, setOn] as const;
}

/** Full settings, on the account page. */
export function NotifySettings() {
  const toast = useToast();
  const { me } = useAuth();
  const s = useGet<{ emailNotifications: boolean; pushDevices: number; emailConfigured: boolean }>(["my-settings"], "/me/settings");
  const [on, setOn] = usePushState();
  const [busy, setBusy] = useState(false);
  const iosNeedsInstall = isIOS() && !isInstalled();

  const turnOn = async () => {
    setBusy(true);
    try {
      const r = await enablePush();
      if (r === "on") {
        setOn(true);
        toast("Pop-ups are on for this device");
        s.refetch();
      } else if (r === "denied") toast("Your browser blocked notifications. Allow them for this site in the browser settings, then try again.", true);
      else toast("This browser can't show pop-up notifications", true);
    } catch (e) {
      toast((e as Error).message, true);
    }
    setBusy(false);
  };

  return (
    <section className="panel">
      <div className="panel-head"><h2>Notifications</h2></div>
      <div className="panel-body stack">
        <p className="ink2">You always see alerts in the bell at the top of the portal. You can also get them as pop-ups on this computer or phone, and by email.</p>

        <div className="row between wrap" style={{ gap: 12 }}>
          <div>
            <b>Pop-ups on this device</b>
            <div className="small muted">{on ? "On. Alerts appear even when the portal isn't open." : "Off on this device."}</div>
          </div>
          {on ? (
            <span className="row">
              <button className="btn" onClick={async () => { try { await api.post("/push/test"); toast("Sent. It should pop up in a few seconds."); } catch (e) { toast((e as Error).message, true); } }}>Send a test</button>
              <button className="btn ghost" onClick={async () => { await disablePush(); setOn(false); s.refetch(); }}>Turn off</button>
            </span>
          ) : (
            <button className="btn primary" disabled={busy || iosNeedsInstall || !pushSupported()} onClick={turnOn}><BellRing /> Turn on pop-ups</button>
          )}
        </div>
        {iosNeedsInstall && (
          <Callout tone="info">On iPhone, add the portal to your home screen first: tap the Share button in Safari, then <b>Add to Home Screen</b>. Open it from the new icon and turn pop-ups on there.</Callout>
        )}

        {me?.user.role !== "STAFF" && (
          <div className="row between wrap" style={{ gap: 12, borderTop: "1px solid var(--line)", paddingTop: 12 }}>
            <div>
              <b>Email copies</b>
              <div className="small muted">
                {s.data?.emailConfigured === false ? "Email isn't connected on the server yet, so nothing is sent." : `Each alert is also emailed to ${me?.user.email}.`}
              </div>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={!!s.data?.emailNotifications}
                onChange={async (e) => { await api.patch("/me/settings", { emailNotifications: e.target.checked }); s.refetch(); toast(e.target.checked ? "Email copies on" : "Email copies off"); }}
              />
              Email me
            </label>
          </div>
        )}
      </div>
    </section>
  );
}

/** A small one-time prompt on the home pages until pop-ups are on (or dismissed). */
export function NotifyPrompt() {
  const toast = useToast();
  const [on, setOn] = usePushState();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem("kcs-notify-prompt") === "hide";
    } catch {
      return false;
    }
  });
  if (hidden || on !== false || !pushSupported()) return null;
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem("kcs-notify-prompt", "hide");
    } catch {
      /* private mode */
    }
  };
  return (
    <div className="callout info" style={{ alignItems: "center" }}>
      <BellRing />
      <div className="grow">
        <b>Get alerts as pop-ups</b>
        <div className="small">{isIOS() && !isInstalled() ? "On iPhone, add the portal to your home screen first (Share, then Add to Home Screen)." : "Urgent incidents, expiring documents and log corrections will pop up on this device."}</div>
      </div>
      {!(isIOS() && !isInstalled()) && (
        <button className="btn primary sm" onClick={async () => { const r = await enablePush(); if (r === "on") { setOn(true); toast("Pop-ups are on"); } else toast("Notifications are blocked in this browser's settings", true); }}>Turn on</button>
      )}
      <button className="btn ghost icon sm" aria-label="Not now" onClick={hide}><X /></button>
    </div>
  );
}
