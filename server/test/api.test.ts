// End-to-end checks of the API against a real database: who can see what, and the main workflows.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { pool, db, schema } from "../src/db/index.js";
import { eq } from "drizzle-orm";

const app = createApp();
const PW = "KindestCare2026";
type Agent = ReturnType<typeof request.agent>;
async function signIn(email: string): Promise<Agent> {
  const a = request.agent(app);
  const r = await a.post("/api/auth/login").send({ email, password: PW });
  expect(r.status).toBe(200);
  return a;
}

let owner: Agent, staff: Agent, entry: Agent, billing: Agent;
beforeAll(async () => {
  owner = await signIn("owner@example.com");
  staff = await signIn("tanya.brooks@example.com");
  entry = await signIn("entry@example.com");
  billing = await signIn("billing@example.com");
});
afterAll(async () => { await pool.end(); });

describe("sign-in", () => {
  it("rejects a wrong password with a plain message", async () => {
    const r = await request(app).post("/api/auth/login").send({ email: "owner@example.com", password: "nope" });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/don't match/);
  });
  it("locks an account after 5 wrong passwords", async () => {
    for (let i = 0; i < 5; i++) await request(app).post("/api/auth/login").send({ email: "qa@example.com", password: "wrong" });
    const r = await request(app).post("/api/auth/login").send({ email: "qa@example.com", password: PW });
    expect(r.status).toBe(429);
    await db.update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.email, "qa@example.com"));
  });
  it("blocks everything when signed out", async () => {
    expect((await request(app).get("/api/clients")).status).toBe(401);
    expect((await request(app).get("/api/notifications")).status).toBe(401);
  });
  it("never caches API responses", async () => {
    const r = await owner.get("/api/clients");
    expect(r.headers["cache-control"]).toBe("no-store");
  });
});

describe("who can see what", () => {
  // [path, owner, staff, data entry, billing]
  const matrix: [string, number, number, number, number][] = [
    ["/api/dashboard", 200, 403, 403, 200],
    ["/api/clients", 200, 403, 403, 200],
    ["/api/staff", 200, 403, 403, 200],
    ["/api/documents", 200, 403, 403, 403],
    ["/api/incidents", 200, 403, 403, 403],
    ["/api/homes", 200, 403, 403, 200],
    ["/api/rent", 200, 403, 403, 200],
    ["/api/emails", 200, 403, 403, 403],
    ["/api/iconnect", 200, 403, 200, 200],
    ["/api/users", 200, 403, 403, 403],
    ["/api/audit", 200, 403, 403, 403],
    ["/api/reviews", 200, 403, 403, 200],
    // Everyone signed in gets their own notifications, tasks and chat.
    ["/api/notifications", 200, 200, 200, 200],
    ["/api/tasks", 200, 200, 200, 200],
    ["/api/chat/channels", 200, 200, 200, 200],
    ["/api/documents/mine", 200, 200, 200, 200],
  ];
  for (const [path, o, s, e, b] of matrix) {
    it(`${path}`, async () => {
      expect((await owner.get(path)).status, "owner").toBe(o);
      expect((await staff.get(path)).status, "staff").toBe(s);
      expect((await entry.get(path)).status, "data entry").toBe(e);
      expect((await billing.get(path)).status, "billing").toBe(b);
    });
  }
  it("staff only ever see their own documents", async () => {
    const mine = await staff.get("/api/documents/mine");
    const tanya = await db.query.staff.findFirst({ where: eq(schema.staff.firstName, "Tanya") });
    expect(mine.body.length).toBeGreaterThan(0);
    expect(mine.body.every((d: { staffId: string }) => d.staffId === tanya!.id)).toBe(true);
  });
  it("staff see only client codes and first names when picking a client", async () => {
    const r = await staff.get("/api/me/clients");
    expect(r.status).toBe(200);
    expect(Object.keys(r.body[0]).sort()).toEqual(["code", "firstName", "id", "services"]);
  });
  it("private chat channels stay private", async () => {
    const r = await staff.get("/api/chat/channels");
    expect(r.body.map((c: { name: string }) => c.name)).not.toContain("incidents");
  });
  it("records views of client records in the audit log", async () => {
    const c = await db.query.clients.findFirst();
    await owner.get(`/api/clients/${c!.id}`);
    const a = await owner.get(`/api/audit?entity=client&entityId=${c!.id}`);
    expect(a.body.some((x: { action: string }) => x.action === "view")).toBe(true);
  });
});

describe("incidents", () => {
  it("staff report; the office gets the deadline and a drafted APD form", async () => {
    const c = await db.query.clients.findFirst({ where: eq(schema.clients.code, "JD01") });
    const r = await staff.post("/api/incidents").send({
      clientId: c!.id,
      occurredAt: new Date().toISOString(),
      description: "James said his roommate's visitor hit him on the arm. Small red mark, no other injury.",
    });
    expect(r.status).toBe(200);
    expect(r.body.severity).toBe("CRITICAL");
    const full = await owner.get(`/api/incidents/${r.body.id}`);
    expect(full.body.oralDeadline).toBeTruthy();
    expect(full.body.draft).toContain("APD INCIDENT REPORT");
    expect(full.body.draft).toContain("JD01");
  });
  it("emails to the incidents inbox need the shared secret", async () => {
    const bad = await request(app).post("/api/inbound/incidents").send({ from: "x@example.com", subject: "x", text: "x" });
    expect(bad.status).toBe(401);
    const ok = await request(app)
      .post("/api/inbound/incidents")
      .set("x-inbound-secret", "inbound-test-secret")
      .send({ from: "marcus.hill@example.com", subject: "TW03 fell", text: "TW03 slipped in the kitchen at 3:15 pm today, no injury. Helped him up and checked him." });
    expect(ok.status).toBe(200);
    expect(ok.body.incidentId).toBeTruthy();
  });
});

describe("rent", () => {
  it("bills emailed to the bills inbox are matched to the right home by account number", async () => {
    const r = await request(app)
      .post("/api/inbound/bills")
      .set("x-inbound-secret", "inbound-test-secret")
      .send({ from: "billing@duke-energy.example", subject: "Your bill for account 9100877001", text: "Amount due: $133.20" });
    expect(r.body.billId).toBeTruthy();
  });
  it("payee emails wait for approval and are only sent once approved", async () => {
    const waiting = await owner.get("/api/emails?status=AWAITING_APPROVAL");
    expect(waiting.body.length).toBeGreaterThan(0);
    const id = waiting.body[0].id;
    expect((await staff.post("/api/emails/approve").send({ ids: [id] })).status).toBe(403);
    const ok = await owner.post("/api/emails/approve").send({ ids: [id] });
    expect(ok.body.approved).toBe(1);
  });
});

describe("weekly log review", () => {
  it("staff mark a correction fixed and the office resolves it", async () => {
    const mine = await staff.get("/api/corrections/mine");
    const c = mine.body[0];
    expect((await staff.post(`/api/corrections/${c.id}/fixed`).send({ reply: "Rewrote the note" })).body.status).toBe("RESUBMITTED");
    expect((await staff.post(`/api/corrections/${c.id}/resolve`)).status).toBe(403);
    expect((await owner.post(`/api/corrections/${c.id}/resolve`)).body.status).toBe("RESOLVED");
  });
  it("won't accept a log for a future date", async () => {
    const c = await db.query.clients.findFirst();
    const r = await staff.post("/api/logs").send({ clientId: c!.id, serviceDate: "2099-01-01", service: "Respite", timeIn: "09:00", timeOut: "10:00", notes: "x" });
    expect(r.status).toBe(400);
  });
});

describe("SOP gaps", () => {
  it("starts with the SOP's document types, with the hire-date rules", async () => {
    const { db, schema } = await import("../src/db/index.js");
    const types = await db.select().from(schema.documentTypes);
    const byCode = Object.fromEntries(types.map((t) => [t.code, t]));
    for (const c of ["L2", "LOCAL", "AGMC", "EMPH", "ZT", "HIPAA", "CPR", "DCCC", "HIV", "RAWP", "SSWI", "RIGHTS", "BACKUP"]) expect(byCode[c]).toBeTruthy();
    expect(byCode.HIPAA.requiredWithinDays).toBe(30);
    expect(byCode.L2.requiredWithinDays).toBe(0);
  });
  it("finds required training that was never filed", async () => {
    const { missingRequiredDocuments } = await import("../src/services/documents.js");
    const out = await missingRequiredDocuments("2026-12-02");
    const jerome = out.find((m) => m.staff.firstName === "Jerome");
    expect(jerome?.items.map((i) => i.code).sort()).toEqual(["HIV", "SSWI"]);
    expect(jerome?.items.every((i) => i.overdue)).toBe(true);
  });
  it("won't save a Personal Supports log without EVV, or a hand-entered EVV without a reason", async () => {
    const a = request.agent(app);
    await a.post("/api/auth/login").send({ email: "office@example.com", password: "KindestCare2026" });
    const clients = (await a.get("/api/clients")).body as { id: string; code: string }[];
    const staff = (await a.get("/api/staff")).body as { id: string }[];
    const base = { staffId: staff[0].id, clientId: clients[0].id, serviceDate: "2026-11-30", service: "Personal Supports", timeIn: "09:00", timeOut: "11:00", notes: "Went shopping together and practiced budgeting with the weekly list." };
    expect((await a.post("/api/logs").send(base)).status).toBe(400);
    expect((await a.post("/api/logs").send({ ...base, evv: "manual" })).status).toBe(400);
    expect((await a.post("/api/logs").send({ ...base, evv: "manual", evvReason: "No signal at the house" })).status).toBe(200);
  });
  it("keeps a removed document in the archive for 5 years", async () => {
    const a = request.agent(app);
    await a.post("/api/auth/login").send({ email: "owner@example.com", password: "KindestCare2026" });
    const docs = (await a.get("/api/documents?status=all")).body as { id: string }[];
    expect((await a.delete(`/api/documents/${docs[0].id}`)).status).toBe(200);
    const { db, schema } = await import("../src/db/index.js");
    const { eq } = await import("drizzle-orm");
    const [kept] = await db.select().from(schema.archivedRecords).where(eq(schema.archivedRecords.entityId, docs[0].id));
    expect(kept.entity).toBe("document");
    expect(kept.keepUntil > "2031-01-01").toBe(true);
  });
});
