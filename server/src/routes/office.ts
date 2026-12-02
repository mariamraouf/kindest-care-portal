// Tasks, chat, email approvals, inbound mail, iConnect queue, QA, notifications, audit, admin jobs.
import { Router } from "express";
import { z } from "zod";
import { eq, and, desc, asc, inArray, gt, isNull, or, ilike, type SQL, sql } from "drizzle-orm";
import { timingSafeEqual } from "node:crypto";
import { db, schema } from "../db/index.js";
import { h, parse, notFound, badRequest, forbidden, zOptDay, zOptText, HttpError } from "../lib/http.js";
import { requireCap, requireAuth, userCan } from "../auth/session.js";
import { audit } from "../lib/audit.js";
import { approveEmails, sendTestEmail } from "../services/email.js";
import { pushKeys, sendPush } from "../services/push.js";
import { processIncidentEmail } from "../services/incidents.js";
import { runJob, JOBS, type JobName } from "../jobs/scheduler.js";
import { ai } from "../services/ai.js";
import { oneDrive } from "../services/onedrive.js";
import { env } from "../env.js";
import { monthStart, today } from "../lib/dates.js";
import { ensureMonth } from "../services/rent.js";
import { notifyRoles } from "../services/notify.js";
import { taskStatusEnum, priorityEnum, entryStatusEnum, qaKindEnum, emailStatusEnum, TASK_TAGS } from "../db/schema.js";

export const office = Router();
export const inbound = Router();

// ---------- Tasks (the board) ----------

const TaskBody = z.object({
  title: z.string().trim().min(1),
  description: zOptText,
  status: z.enum(taskStatusEnum.enumValues).optional(),
  priority: z.enum(priorityEnum.enumValues).optional(),
  dueDate: zOptDay,
  assigneeId: z.string().nullable().optional(),
  tag: z.enum(TASK_TAGS).nullable().optional(),
  link: zOptText,
  position: z.number().int().optional(),
});

office.get("/tasks", h(async (req) => {
  const conds: SQL[] = [];
  const all = userCan(req, "tasks.all") && req.query.mine !== "1";
  if (!all) conds.push(eq(schema.tasks.assigneeId, req.user!.id));
  if (req.query.tag) conds.push(eq(schema.tasks.tag, String(req.query.tag)));
  if (req.query.assigneeId && all) conds.push(eq(schema.tasks.assigneeId, String(req.query.assigneeId)));
  if (req.query.done !== "1") {
    // Done tasks only stay on the board for 14 days.
    conds.push(or(inArray(schema.tasks.status, ["TODO", "IN_PROGRESS"]), gt(schema.tasks.completedAt, new Date(Date.now() - 14 * 86400_000)))!);
  }
  return db.query.tasks.findMany({
    where: conds.length ? and(...conds) : undefined,
    with: { assignee: { columns: { id: true, name: true } } },
    orderBy: [asc(schema.tasks.position), asc(schema.tasks.dueDate), desc(schema.tasks.createdAt)],
    limit: 500,
  });
}));

office.post("/tasks", h(async (req) => {
  const b = parse(TaskBody, req.body);
  if (!userCan(req, "tasks.all")) b.assigneeId = req.user!.id;
  const [t] = await db.insert(schema.tasks).values({ ...b, createdById: req.user!.id }).returning();
  return t;
}));

office.patch("/tasks/:id", h(async (req) => {
  const t = await db.query.tasks.findFirst({ where: eq(schema.tasks.id, String(req.params.id)) });
  if (!t) throw notFound("Task");
  if (!userCan(req, "tasks.all") && t.assigneeId !== req.user!.id) throw forbidden();
  const b = parse(TaskBody.partial(), req.body);
  const set: Record<string, unknown> = { ...b };
  if (b.status === "DONE" && t.status !== "DONE") set.completedAt = new Date();
  if (b.status && b.status !== "DONE") set.completedAt = null;
  const [u] = await db.update(schema.tasks).set(set).where(eq(schema.tasks.id, t.id)).returning();
  return u;
}));

office.delete("/tasks/:id", requireCap("tasks.all"), h(async (req) => {
  await db.delete(schema.tasks).where(eq(schema.tasks.id, String(req.params.id)));
  return { ok: true };
}));

office.get("/people/assignable", h(async () => {
  return db
    .select({ id: schema.users.id, name: schema.users.name, role: schema.users.role })
    .from(schema.users)
    .where(eq(schema.users.active, true))
    .orderBy(asc(schema.users.name));
}));

// ---------- Chat ----------

office.get("/chat/channels", h(async (req) => {
  const me = req.user!.id;
  const rows = await db.query.chatChannels.findMany({ with: { members: true }, orderBy: [asc(schema.chatChannels.name)] });
  const visible = rows.filter((c) => !c.isPrivate || c.members.some((m) => m.userId === me));
  const unread = await Promise.all(
    visible.map(async (c) => {
      const mine = c.members.find((m) => m.userId === me);
      const since = mine?.lastReadAt ?? new Date(0);
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.chatMessages)
        .where(and(eq(schema.chatMessages.channelId, c.id), gt(schema.chatMessages.createdAt, since), sql`${schema.chatMessages.authorId} <> ${me}`));
      return n;
    }),
  );
  return visible.map((c, i) => ({ id: c.id, name: c.name, topic: c.topic, isPrivate: c.isPrivate, unread: unread[i], members: c.members.length }));
}));

office.post("/chat/channels", requireCap("tasks.all"), h(async (req) => {
  const b = parse(z.object({
    name: z.string().trim().min(2).max(40).transform((s) => s.toLowerCase().replace(/[^a-z0-9-]+/g, "-")),
    topic: zOptText,
    isPrivate: z.boolean().default(false),
    memberIds: z.array(z.string()).default([]),
  }), req.body);
  const [c] = await db.insert(schema.chatChannels).values({ name: b.name, topic: b.topic, isPrivate: b.isPrivate }).returning();
  const ids = [...new Set([req.user!.id, ...b.memberIds])];
  await db.insert(schema.channelMembers).values(ids.map((userId) => ({ channelId: c.id, userId }))).onConflictDoNothing();
  return c;
}));

async function canSeeChannel(channelId: string, userId: string) {
  const c = await db.query.chatChannels.findFirst({ where: eq(schema.chatChannels.id, channelId), with: { members: true } });
  if (!c) throw notFound("Channel");
  if (c.isPrivate && !c.members.some((m) => m.userId === userId)) throw forbidden();
  return c;
}

office.get("/chat/channels/:id/messages", h(async (req) => {
  const c = await canSeeChannel(String(req.params.id), req.user!.id);
  const after = req.query.after ? new Date(String(req.query.after)) : null;
  const rows = await db.query.chatMessages.findMany({
    where: and(eq(schema.chatMessages.channelId, c.id), after ? gt(schema.chatMessages.createdAt, after) : undefined),
    with: { author: { columns: { id: true, name: true, role: true } } },
    orderBy: [desc(schema.chatMessages.createdAt)],
    limit: 100,
  });
  return rows.reverse();
}));

office.post("/chat/channels/:id/messages", h(async (req) => {
  const c = await canSeeChannel(String(req.params.id), req.user!.id);
  const b = parse(z.object({ body: z.string().trim().min(1).max(4000) }), req.body);
  const [m] = await db.insert(schema.chatMessages).values({ channelId: c.id, authorId: req.user!.id, body: b.body }).returning();
  await db
    .insert(schema.channelMembers)
    .values({ channelId: c.id, userId: req.user!.id, lastReadAt: new Date() })
    .onConflictDoUpdate({ target: [schema.channelMembers.channelId, schema.channelMembers.userId], set: { lastReadAt: new Date() } });
  return m;
}));

office.post("/chat/channels/:id/read", h(async (req) => {
  const c = await canSeeChannel(String(req.params.id), req.user!.id);
  await db
    .insert(schema.channelMembers)
    .values({ channelId: c.id, userId: req.user!.id, lastReadAt: new Date() })
    .onConflictDoUpdate({ target: [schema.channelMembers.channelId, schema.channelMembers.userId], set: { lastReadAt: new Date() } });
  return { ok: true };
}));

// ---------- Email approvals ----------

office.get("/emails", requireCap("emails.approve"), h(async (req) => {
  const status = String(req.query.status ?? "AWAITING_APPROVAL");
  const where = (emailStatusEnum.enumValues as readonly string[]).includes(status) ? eq(schema.emailOutbox.status, status as never) : undefined;
  return db.select().from(schema.emailOutbox).where(where).orderBy(desc(schema.emailOutbox.createdAt)).limit(200);
}));

office.patch("/emails/:id", requireCap("emails.approve"), h(async (req) => {
  const b = parse(z.object({ to: z.string().optional(), subject: z.string().optional(), body: z.string().optional() }), req.body);
  const [e] = await db
    .update(schema.emailOutbox)
    .set(b)
    .where(and(eq(schema.emailOutbox.id, String(req.params.id)), inArray(schema.emailOutbox.status, ["DRAFT", "AWAITING_APPROVAL", "FAILED"])))
    .returning();
  if (!e) throw badRequest("This email has already been sent and can't be changed");
  return e;
}));

office.post("/emails/approve", requireCap("emails.approve"), h(async (req) => {
  const b = parse(z.object({ ids: z.array(z.string()).min(1) }), req.body);
  const n = await approveEmails(b.ids, req.user!.id);
  await audit(req, "approve", "email", null, { ids: b.ids });
  void runJob("emails");
  return { approved: n };
}));

office.post("/emails/:id/cancel", requireCap("emails.approve"), h(async (req) => {
  await db
    .update(schema.emailOutbox)
    .set({ status: "CANCELLED" })
    .where(and(eq(schema.emailOutbox.id, String(req.params.id)), inArray(schema.emailOutbox.status, ["DRAFT", "AWAITING_APPROVAL", "FAILED"])));
  return { ok: true };
}));

office.post("/emails/:id/retry", requireCap("emails.approve"), h(async (req) => {
  await db.update(schema.emailOutbox).set({ status: "APPROVED", error: null }).where(and(eq(schema.emailOutbox.id, String(req.params.id)), eq(schema.emailOutbox.status, "FAILED")));
  void runJob("emails");
  return { ok: true };
}));

// ---------- iConnect entry queue ----------

office.get("/iconnect", requireCap("iconnect.work"), h(async (req) => {
  const status = String(req.query.status ?? "open");
  const where = status === "open" ? inArray(schema.iconnectEntries.status, ["TODO", "ENTERED"]) : undefined;
  return db.query.iconnectEntries.findMany({
    where,
    with: { client: { columns: { id: true, code: true } }, assignee: { columns: { id: true, name: true } } },
    orderBy: [asc(schema.iconnectEntries.dueDate), desc(schema.iconnectEntries.createdAt)],
  });
}));

office.post("/iconnect", requireCap("iconnect.work"), h(async (req) => {
  const b = parse(z.object({ title: z.string().trim().min(1), details: zOptText, clientId: z.string().nullable().optional(), dueDate: zOptDay, assigneeId: z.string().nullable().optional() }), req.body);
  const [e] = await db.insert(schema.iconnectEntries).values(b).returning();
  return e;
}));

office.patch("/iconnect/:id", requireCap("iconnect.work"), h(async (req) => {
  const b = parse(z.object({ status: z.enum(entryStatusEnum.enumValues).optional(), details: zOptText, assigneeId: z.string().nullable().optional() }), req.body);
  if (b.status === "VERIFIED" && req.user!.role === "DATA_ENTRY") throw forbidden("The office checks and verifies entries");
  const set: Record<string, unknown> = { ...b };
  if (b.status === "ENTERED") set.enteredAt = new Date();
  const [e] = await db.update(schema.iconnectEntries).set(set).where(eq(schema.iconnectEntries.id, String(req.params.id))).returning();
  if (!e) throw notFound("Entry");
  await audit(req, "update", "iconnect_entry", e.id, b);
  return e;
}));

// ---------- QA reviews ----------

office.get("/qa", requireCap("qa.read"), h(async (req) => {
  const open = req.query.status !== "all";
  return db.query.qaReviews.findMany({
    where: open ? inArray(schema.qaReviews.status, ["TODO", "IN_PROGRESS"]) : undefined,
    with: { assignee: { columns: { id: true, name: true } } },
    orderBy: [asc(schema.qaReviews.dueDate)],
  });
}));
office.post("/qa", requireCap("qa.write"), h(async (req) => {
  const b = parse(z.object({ kind: z.enum(qaKindEnum.enumValues), title: z.string().trim().min(1), dueDate: z.string(), assigneeId: z.string().nullable().optional() }), req.body);
  const [q] = await db.insert(schema.qaReviews).values(b).returning();
  return q;
}));
office.patch("/qa/:id", requireCap("qa.write"), h(async (req) => {
  const b = parse(z.object({ status: z.enum(taskStatusEnum.enumValues).optional(), findings: zOptText, assigneeId: z.string().nullable().optional() }), req.body);
  const set: Record<string, unknown> = { ...b };
  if (b.status === "DONE") set.completedAt = new Date();
  const [q] = await db.update(schema.qaReviews).set(set).where(eq(schema.qaReviews.id, String(req.params.id))).returning();
  if (!q) throw notFound("Review");
  await audit(req, "update", "qa_review", q.id);
  return q;
}));

// ---------- Notifications ----------

office.get("/notifications", h(async (req) => {
  return db.select().from(schema.notifications).where(eq(schema.notifications.userId, req.user!.id)).orderBy(desc(schema.notifications.createdAt)).limit(50);
}));
office.post("/notifications/read-all", h(async (req) => {
  await db.update(schema.notifications).set({ readAt: new Date() }).where(and(eq(schema.notifications.userId, req.user!.id), isNull(schema.notifications.readAt)));
  return { ok: true };
}));
office.post("/notifications/:id/read", h(async (req) => {
  await db.update(schema.notifications).set({ readAt: new Date() }).where(and(eq(schema.notifications.id, String(req.params.id)), eq(schema.notifications.userId, req.user!.id)));
  return { ok: true };
}));

// ---------- Pop-up notifications and notification settings ----------

office.get("/push/key", h(async () => ({ publicKey: (await pushKeys()).publicKey })));

office.post("/push/subscribe", h(async (req) => {
  const b = parse(z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }), req.body);
  await db
    .insert(schema.pushSubscriptions)
    .values({ userId: req.user!.id, endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth, userAgent: req.header("user-agent")?.slice(0, 200) ?? null })
    .onConflictDoUpdate({ target: schema.pushSubscriptions.endpoint, set: { userId: req.user!.id, p256dh: b.keys.p256dh, auth: b.keys.auth } });
  return { ok: true };
}));

office.post("/push/unsubscribe", h(async (req) => {
  const b = parse(z.object({ endpoint: z.string() }), req.body);
  await db.delete(schema.pushSubscriptions).where(and(eq(schema.pushSubscriptions.endpoint, b.endpoint), eq(schema.pushSubscriptions.userId, req.user!.id)));
  return { ok: true };
}));

office.post("/push/test", h(async (req) => {
  const r = await sendPush([req.user!.id], { title: "Notifications are working", body: "This is how alerts from the portal will look.", link: "/" });
  if (!r.devices) throw badRequest("Pop-ups aren't turned on for any of your devices yet");
  return r;
}));

office.get("/me/settings", h(async (req) => {
  const u = await db.query.users.findFirst({ where: eq(schema.users.id, req.user!.id) });
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, req.user!.id));
  return { emailNotifications: u!.emailNotifications, pushDevices: n, emailConfigured: !!env.SMTP_HOST };
}));

office.patch("/me/settings", h(async (req) => {
  const b = parse(z.object({ emailNotifications: z.boolean() }), req.body);
  await db.update(schema.users).set({ emailNotifications: b.emailNotifications }).where(eq(schema.users.id, req.user!.id));
  return { ok: true };
}));

/** Sends a real email straight away, so the mailbox settings can be checked. */
office.post("/admin/test-email", requireCap("settings.manage"), h(async (req) => {
  const b = parse(z.object({ to: z.string().email() }), req.body);
  if (!env.SMTP_HOST) throw badRequest("No mailbox is connected yet. Set the SMTP settings on the server first.");
  try {
    await sendTestEmail(b.to);
  } catch (e) {
    throw badRequest(`The mailbox refused the email: ${(e as Error).message}`);
  }
  await audit(req, "test_email", "email", null, { to: b.to });
  return { ok: true };
}));

// ---------- Audit log ----------

office.get("/audit", requireCap("audit.read"), h(async (req) => {
  const conds: SQL[] = [];
  if (req.query.entity) conds.push(eq(schema.auditLogs.entity, String(req.query.entity)));
  if (req.query.entityId) conds.push(eq(schema.auditLogs.entityId, String(req.query.entityId)));
  if (req.query.userId) conds.push(eq(schema.auditLogs.userId, String(req.query.userId)));
  if (req.query.action) conds.push(ilike(schema.auditLogs.action, String(req.query.action)));
  return db.query.auditLogs.findMany({
    where: conds.length ? and(...conds) : undefined,
    with: { user: { columns: { id: true, name: true } } },
    orderBy: [desc(schema.auditLogs.createdAt)],
    limit: Math.min(Number(req.query.limit ?? 200), 1000),
  });
}));

// ---------- Admin: system status and running jobs by hand ----------

office.get("/admin/system", requireCap("settings.manage"), h(async () => {
  const runs = await db.select().from(schema.jobRuns).orderBy(desc(schema.jobRuns.startedAt)).limit(30);
  return {
    ai: { provider: env.AI_PROVIDER, name: ai.name },
    email: { configured: !!env.SMTP_HOST, from: env.MAIL_FROM },
    oneDrive: { configured: oneDrive.configured() },
    inbound: { configured: !!env.INBOUND_EMAIL_SECRET },
    requireMfa: env.REQUIRE_MFA,
    timezone: env.AGENCY_TIMEZONE,
    jobs: Object.keys(JOBS),
    runs,
  };
}));

office.post("/admin/jobs/:name", requireCap("settings.manage"), h(async (req) => {
  const name = String(req.params.name) as JobName;
  if (!(name in JOBS)) throw notFound("Job");
  const result = await runJob(name);
  await audit(req, "run_job", "job", name);
  return result;
}));

// ---------- Dashboard ----------

office.get("/dashboard", requireCap("dashboard"), h(async (req) => {
  const counts = await db
    .select({ status: schema.documents.status, n: sql<number>`count(*)::int` })
    .from(schema.documents)
    .groupBy(schema.documents.status);
  const docCount = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>;
  const { attentionDocuments } = await import("../services/documents.js");
  const [attention, incidents, corrections, emailsWaiting, forms, sas, notCleared, myTasks, rent] = await Promise.all([
    attentionDocuments(12),
    db.query.incidents.findMany({
      where: inArray(schema.incidents.status, ["NEW", "DRAFTED", "IN_REVIEW", "FOLLOW_UP"]),
      with: { client: { columns: { code: true } } },
      orderBy: [asc(schema.incidents.writtenDeadline)],
      limit: 10,
    }),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.corrections).where(eq(schema.corrections.status, "OPEN")),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.emailOutbox).where(eq(schema.emailOutbox.status, "AWAITING_APPROVAL")),
    db.query.formTasks.findMany({
      where: inArray(schema.formTasks.status, ["TODO", "DRAFTED", "IN_REVIEW"]),
      with: { client: { columns: { code: true } } },
      orderBy: [asc(schema.formTasks.dueDate)],
      limit: 8,
    }),
    db.query.serviceAuthorizations.findMany({
      where: and(sql`${schema.serviceAuthorizations.endDate} >= ${today()}`, sql`${schema.serviceAuthorizations.endDate} <= (${today()}::date + 45)`),
      with: { client: { columns: { id: true, code: true } } },
      orderBy: [asc(schema.serviceAuthorizations.endDate)],
      limit: 8,
    }),
    db.select({ id: schema.staff.id, firstName: schema.staff.firstName, lastName: schema.staff.lastName }).from(schema.staff).where(and(eq(schema.staff.cleared, false), eq(schema.staff.active, true))),
    db.query.tasks.findMany({
      where: and(eq(schema.tasks.assigneeId, req.user!.id), inArray(schema.tasks.status, ["TODO", "IN_PROGRESS"])),
      orderBy: [asc(schema.tasks.dueDate)],
      limit: 8,
    }),
    db.query.rentShares.findMany({ where: isNull(schema.rentShares.reimbursedAt), with: { email: { columns: { status: true } } } }),
  ]);
  const unassignedTasks = userCan(req, "tasks.all")
    ? await db.query.tasks.findMany({
        where: and(isNull(schema.tasks.assigneeId), inArray(schema.tasks.status, ["TODO", "IN_PROGRESS"])),
        orderBy: [asc(schema.tasks.dueDate)],
        limit: 8,
      })
    : [];
  return {
    documents: {
      expired: docCount.EXPIRED ?? 0,
      urgent: docCount.URGENT ?? 0,
      expiring: docCount.EXPIRING ?? 0,
      valid: docCount.VALID ?? 0,
      attention,
    },
    incidents,
    openCorrections: corrections[0].n,
    emailsAwaiting: emailsWaiting[0].n,
    forms,
    authorizations: sas,
    notCleared,
    myTasks,
    unassignedTasks,
    rent: {
      outstandingShares: rent.filter((r) => r.email?.status === "SENT").length,
      outstandingAmount: rent.filter((r) => r.email?.status === "SENT").reduce((s, r) => s + Number(r.amount), 0).toFixed(2),
    },
  };
}));

// ---------- Staff "my portal" ----------

office.get("/me/clients", h(async (req) => {
  // Minimum necessary: code and first name only, for picking a client on a log or incident.
  if (!userCan(req, "logs.submit") && !userCan(req, "incidents.report")) throw forbidden();
  const rows = await db
    .select({ id: schema.clients.id, code: schema.clients.code, firstName: schema.clients.firstName, services: schema.clients.services })
    .from(schema.clients)
    .where(eq(schema.clients.active, true))
    .orderBy(asc(schema.clients.code));
  return rows;
}));

// ---------- Inbound email webhook (incidents and bills mailboxes) ----------
// Point your mail provider's inbound webhook (or a mailbox rule + forwarder) at POST /api/inbound/:mailbox
// with header X-Inbound-Secret. Body: { from, subject, text }.

function checkSecret(given: string | undefined) {
  if (!env.INBOUND_EMAIL_SECRET) throw new HttpError(503, "Inbound email isn't set up");
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(env.INBOUND_EMAIL_SECRET);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(401, "Not allowed");
}

inbound.post("/inbound/:mailbox", h(async (req) => {
  checkSecret(req.header("x-inbound-secret"));
  const mailbox = String(req.params.mailbox);
  if (!["incidents", "bills"].includes(mailbox)) throw notFound("Mailbox");
  const b = parse(z.object({ from: z.string(), subject: z.string().default(""), text: z.string().default("") }), req.body);
  const [m] = await db.insert(schema.inboundEmails).values({ mailbox, fromAddress: b.from, subject: b.subject, body: b.text }).returning();
  if (mailbox === "incidents") {
    const inc = await processIncidentEmail(m.id);
    return { ok: true, incidentId: inc?.id ?? null };
  }
  // Bills: match the account number to a home's utility account and add the bill to this month.
  const amount = b.text.match(/(?:amount due|total due|balance due|amount)[^$0-9]{0,20}\$?\s?([0-9,]+\.\d{2})/i)?.[1];
  const homes = await db.select().from(schema.homes).where(eq(schema.homes.active, true));
  const hay = `${b.subject}\n${b.text}`;
  let matched: { homeId: string; kind: string; provider: string } | null = null;
  for (const hm of homes) {
    for (const u of hm.utilityAccounts) {
      if (u.account && hay.includes(u.account)) matched = { homeId: hm.id, kind: u.kind, provider: u.provider };
    }
  }
  if (matched && amount) {
    const month = monthStart(today());
    await ensureMonth(month);
    const p = await db.query.rentPeriods.findFirst({ where: and(eq(schema.rentPeriods.homeId, matched.homeId), eq(schema.rentPeriods.month, month)) });
    if (p) {
      const [bill] = await db
        .insert(schema.utilityBills)
        .values({ rentPeriodId: p.id, kind: matched.kind as never, provider: matched.provider, amount: Number(amount.replace(/,/g, "")).toFixed(2), receivedVia: "email" })
        .returning();
      await db.update(schema.inboundEmails).set({ processedAt: new Date(), resultType: "utility_bill", resultId: bill.id }).where(eq(schema.inboundEmails.id, m.id));
      return { ok: true, billId: bill.id };
    }
  }
  await db.update(schema.inboundEmails).set({ processedAt: new Date(), error: "Couldn't match the bill to a home" }).where(eq(schema.inboundEmails.id, m.id));
  await notifyRoles(["ADMIN", "BILLING"], "A bill email needs adding by hand", b.subject, "/rent");
  return { ok: true, matched: false };
}));

export { requireAuth };
