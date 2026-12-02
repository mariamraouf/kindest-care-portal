// Proves notifications actually leave the server: real emails into a local test mailbox,
// and real encrypted Web Push messages to a local push endpoint.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import http from "node:http";
import https from "node:https";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createECDH, randomBytes } from "node:crypto";
import { SMTPServer } from "smtp-server";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.js";
import { pool, db, schema } from "../src/db/index.js";
import { notifyUsers } from "../src/services/notify.js";
import { sendApprovedEmails } from "../src/services/email.js";
import { sendPush } from "../src/services/push.js";

const mails: { to: string; raw: string }[] = [];
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ["STARTTLS"],
  onData(stream, session, cb) {
    let raw = "";
    stream.on("data", (c) => (raw += c));
    stream.on("end", () => {
      mails.push({ to: session.envelope.rcptTo.map((r) => r.address).join(","), raw });
      cb();
    });
  },
});

const pushes: { path: string; headers: http.IncomingHttpHeaders; bytes: number }[] = [];
let pushStatus = 201;
// Real push services are HTTPS, so the fake device endpoint is too (self-signed, trusted only inside this test).
const certDir = mkdtempSync(join(tmpdir(), "push-"));
execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${certDir}/k.pem -out ${certDir}/c.pem -days 1 -subj /CN=127.0.0.1`, { stdio: "ignore" });
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const pushServer = https.createServer({ key: readFileSync(`${certDir}/k.pem`), cert: readFileSync(`${certDir}/c.pem`) }, (req: http.IncomingMessage, res: http.ServerResponse) => {
  let n = 0;
  req.on("data", (c) => (n += c.length));
  req.on("end", () => {
    pushes.push({ path: req.url!, headers: req.headers, bytes: n });
    res.statusCode = pushStatus;
    res.end();
  });
});

const app = createApp();
let owner: ReturnType<typeof request.agent>;
let ownerId: string;

beforeAll(async () => {
  await new Promise<void>((r) => smtp.listen(2526, "127.0.0.1", r));
  await new Promise<void>((r) => pushServer.listen(2527, "127.0.0.1", r));
  owner = request.agent(app);
  await owner.post("/api/auth/login").send({ email: "owner@example.com", password: "KindestCare2026" });
  ownerId = (await db.query.users.findFirst({ where: eq(schema.users.email, "owner@example.com") }))!.id;
});
afterAll(async () => {
  smtp.close();
  pushServer.close();
  await pool.end();
});

function fakeDevice() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}

describe("email", () => {
  it("the test-email button sends a real email", async () => {
    const r = await owner.post("/api/admin/test-email").send({ to: "check@example.com" });
    expect(r.status).toBe(200);
    expect(mails.some((m) => m.to === "check@example.com" && m.raw.includes("test email"))).toBe(true);
  });
  it("every notification to office staff is also emailed, with a link back to the portal", async () => {
    mails.length = 0;
    await notifyUsers([ownerId], "Expired: Car insurance for Marcus Hill", "expired on Dec 1, 2026", "/staff/abc");
    await sendApprovedEmails();
    const m = mails.find((x) => x.to === "owner@example.com");
    expect(m).toBeTruthy();
    expect(m!.raw).toContain("Car insurance for Marcus Hill");
    expect(m!.raw).toContain("https://portal.example.com/staff/abc");
  });
  it("respects the email setting", async () => {
    mails.length = 0;
    await owner.patch("/api/me/settings").send({ emailNotifications: false });
    await notifyUsers([ownerId], "Something new", undefined, "/");
    await sendApprovedEmails();
    expect(mails.filter((x) => x.to === "owner@example.com")).toHaveLength(0);
    await owner.patch("/api/me/settings").send({ emailNotifications: true });
  });
});

describe("pop-up notifications", () => {
  it("hands out the server's public key", async () => {
    const r = await owner.get("/api/push/key");
    expect(r.body.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
  });
  it("sends an encrypted push to every device the person turned pop-ups on for", async () => {
    await owner.post("/api/push/subscribe").send({ endpoint: "https://127.0.0.1:2527/device-1", keys: fakeDevice() });
    await owner.post("/api/push/subscribe").send({ endpoint: "https://127.0.0.1:2527/device-2", keys: fakeDevice() });
    pushes.length = 0;
    await notifyUsers([ownerId], "CRITICAL incident: oral report to APD by 3:15 PM", "Abuse, neglect or exploitation", "/incidents/x");
    expect(pushes.map((p) => p.path).sort()).toEqual(["/device-1", "/device-2"]);
    expect(pushes[0].headers["content-encoding"]).toBe("aes128gcm"); // encrypted payload
    expect(pushes[0].headers.authorization).toMatch(/^vapid t=/);
    expect(pushes[0].bytes).toBeGreaterThan(50);
  });
  it("forgets a device that has unsubscribed", async () => {
    pushStatus = 410;
    await sendPush([ownerId], { title: "x" });
    pushStatus = 201;
    const left = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, ownerId));
    expect(left).toHaveLength(0);
  });
});
