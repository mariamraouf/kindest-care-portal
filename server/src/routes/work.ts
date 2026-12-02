// Forms, incidents, service logs and weekly review.
import { Router } from "express";
import { z } from "zod";
import { eq, and, desc, asc, gte, lte, inArray, type SQL } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { h, parse, notFound, badRequest, forbidden, zDay, zOptText } from "../lib/http.js";
import { requireCap, userCan } from "../auth/session.js";
import { audit } from "../lib/audit.js";
import { addDays, weekStart, today } from "../lib/dates.js";
import { draftForm, formLabel } from "../services/forms.js";
import { createIncident, draftIncident } from "../services/incidents.js";
import { reviewStaffWeek, runWeeklyReview, resolveIfDone } from "../services/logReview.js";
import { CRITICAL_CATEGORIES, REPORTABLE_CATEGORIES } from "../services/ai.js";
import { formKindEnum, formStatusEnum, incidentStatusEnum, type FollowUp } from "../db/schema.js";

export const work = Router();

// ---------- Plans and summaries ----------

work.get("/forms", requireCap("forms.read"), h(async (req) => {
  const status = String(req.query.status ?? "open");
  const where = status === "open" ? inArray(schema.formTasks.status, ["TODO", "DRAFTED", "IN_REVIEW"]) : status === "all" ? undefined : eq(schema.formTasks.status, status as never);
  return db.query.formTasks.findMany({
    where,
    with: { client: { columns: { id: true, code: true, firstName: true, lastName: true } }, assignee: { columns: { id: true, name: true } } },
    orderBy: [asc(schema.formTasks.dueDate)],
  });
}));

work.get("/forms/:id", requireCap("forms.read"), h(async (req) => {
  const f = await db.query.formTasks.findFirst({
    where: eq(schema.formTasks.id, String(req.params.id)),
    with: { client: true, assignee: { columns: { id: true, name: true } } },
  });
  if (!f) throw notFound("Form");
  await audit(req, "view", "form", f.id);
  return f;
}));

work.post("/forms", requireCap("forms.write"), h(async (req) => {
  const b = parse(z.object({ clientId: z.string(), kind: z.enum(formKindEnum.enumValues), dueDate: zDay, title: z.string().optional() }), req.body);
  const c = await db.query.clients.findFirst({ where: eq(schema.clients.id, b.clientId) });
  if (!c) throw badRequest("Choose a client");
  const [f] = await db.insert(schema.formTasks).values({ ...b, title: b.title || `${formLabel(b.kind)}: ${c.code}`, assigneeId: req.user!.id }).returning();
  await audit(req, "create", "form", f.id);
  return f;
}));

work.patch("/forms/:id", requireCap("forms.write"), h(async (req) => {
  const b = parse(z.object({ ownerUpdate: zOptText, draft: zOptText, finalUrl: zOptText, status: z.enum(formStatusEnum.enumValues).optional(), dueDate: zDay.optional() }), req.body);
  const [f] = await db.update(schema.formTasks).set(b).where(eq(schema.formTasks.id, String(req.params.id))).returning();
  if (!f) throw notFound("Form");
  await audit(req, "update", "form", f.id, { fields: Object.keys(b) });
  return f;
}));

work.post("/forms/:id/draft", requireCap("forms.write"), h(async (req) => {
  const f = await draftForm(String(req.params.id));
  await audit(req, "ai_draft", "form", f.id);
  return f;
}));

work.post("/forms/:id/signed", requireCap("forms.write"), h(async (req) => {
  const b = parse(z.object({ finalUrl: zOptText }), req.body);
  const [f] = await db
    .update(schema.formTasks)
    .set({ status: "SIGNED", signedAt: new Date(), finalUrl: b.finalUrl ?? undefined })
    .where(eq(schema.formTasks.id, String(req.params.id)))
    .returning();
  if (!f) throw notFound("Form");
  await db.update(schema.tasks).set({ status: "DONE", completedAt: new Date() }).where(eq(schema.tasks.sourceKey, `form:${f.id}`));
  await audit(req, "signed", "form", f.id);
  return f;
}));

// ---------- Incidents ----------

work.get("/incidents/categories", h(async () => ({ critical: CRITICAL_CATEGORIES, reportable: REPORTABLE_CATEGORIES })));

work.get("/incidents", requireCap("incidents.read"), h(async (req) => {
  const open = req.query.status !== "all";
  return db.query.incidents.findMany({
    where: open ? inArray(schema.incidents.status, ["NEW", "DRAFTED", "IN_REVIEW", "FOLLOW_UP"]) : undefined,
    with: { client: { columns: { id: true, code: true } }, staff: { columns: { id: true, firstName: true, lastName: true } } },
    orderBy: [desc(schema.incidents.receivedAt)],
    limit: 300,
  });
}));

work.get("/incidents/:id", requireCap("incidents.read"), h(async (req) => {
  const i = await db.query.incidents.findFirst({
    where: eq(schema.incidents.id, String(req.params.id)),
    with: { client: true, staff: true },
  });
  if (!i) throw notFound("Incident");
  await audit(req, "view", "incident", i.id);
  return i;
}));

const IncidentBody = z.object({
  clientId: z.string().nullable().optional(),
  staffId: z.string().nullable().optional(),
  occurredAt: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)),
  severity: z.enum(["CRITICAL", "REPORTABLE"]).optional(),
  category: z.string().optional(),
  location: zOptText,
  description: z.string().trim().min(10, "Describe what happened in a few sentences"),
  actionsTaken: zOptText,
});

/** Anyone who can report (office or staff) can file an incident. Staff are recorded as the reporter. */
work.post("/incidents", h(async (req) => {
  if (!userCan(req, "incidents.report")) throw forbidden();
  const b = parse(IncidentBody, req.body);
  const isStaff = req.user!.role === "STAFF";
  const inc = await createIncident({
    clientId: b.clientId ?? null,
    staffId: isStaff ? req.user!.staffId : (b.staffId ?? null),
    reportedBy: req.user!.name,
    occurredAt: new Date(b.occurredAt),
    severity: b.severity,
    category: b.category,
    location: b.location,
    description: b.description,
    actionsTaken: b.actionsTaken,
  });
  await audit(req, "create", "incident", inc.id);
  return isStaff ? { id: inc.id, severity: inc.severity, ok: true } : inc;
}));

work.patch("/incidents/:id", requireCap("incidents.write"), h(async (req) => {
  const b = parse(IncidentBody.partial().extend({ draft: zOptText, status: z.enum(incidentStatusEnum.enumValues).optional() }), req.body);
  const set: Record<string, unknown> = { ...b };
  if (b.occurredAt) set.occurredAt = new Date(b.occurredAt);
  const [i] = await db.update(schema.incidents).set(set).where(eq(schema.incidents.id, String(req.params.id))).returning();
  if (!i) throw notFound("Incident");
  await audit(req, "update", "incident", i.id, { fields: Object.keys(b) });
  return i;
}));

work.post("/incidents/:id/redraft", requireCap("incidents.write"), h(async (req) => {
  const i = await draftIncident(String(req.params.id));
  if (!i) throw notFound("Incident");
  await audit(req, "ai_draft", "incident", i.id);
  return i;
}));

work.post("/incidents/:id/sent", requireCap("incidents.write"), h(async (req) => {
  const [i] = await db
    .update(schema.incidents)
    .set({ status: "SENT_TO_APD", sentToApdAt: new Date() })
    .where(eq(schema.incidents.id, String(req.params.id)))
    .returning();
  if (!i) throw notFound("Incident");
  await db.update(schema.tasks).set({ status: "DONE", completedAt: new Date() }).where(eq(schema.tasks.sourceKey, `incident:${i.id}:review`));
  await audit(req, "sent_to_apd", "incident", i.id);
  return i;
}));

work.post("/incidents/:id/wsc", requireCap("incidents.write"), h(async (req) => {
  const [i] = await db.update(schema.incidents).set({ wscNotifiedAt: new Date() }).where(eq(schema.incidents.id, String(req.params.id))).returning();
  if (!i) throw notFound("Incident");
  await audit(req, "wsc_notified", "incident", i.id);
  return i;
}));

work.post("/incidents/:id/hotline", requireCap("incidents.write"), h(async (req) => {
  const b = parse(z.object({ reference: zOptText }), req.body);
  const [i] = await db
    .update(schema.incidents)
    .set({ hotlineCalled: true, hotlineRef: b.reference })
    .where(eq(schema.incidents.id, String(req.params.id)))
    .returning();
  if (!i) throw notFound("Incident");
  await audit(req, "hotline_logged", "incident", i.id);
  return i;
}));

work.post("/incidents/:id/follow-up", requireCap("incidents.write"), h(async (req) => {
  const b = parse(z.object({ note: z.string().trim().min(1) }), req.body);
  const cur = await db.query.incidents.findFirst({ where: eq(schema.incidents.id, String(req.params.id)) });
  if (!cur) throw notFound("Incident");
  const followUps: FollowUp[] = [...cur.followUps, { at: new Date().toISOString(), by: req.user!.name, note: b.note }];
  const [i] = await db.update(schema.incidents).set({ followUps }).where(eq(schema.incidents.id, cur.id)).returning();
  await audit(req, "follow_up", "incident", i.id);
  return i;
}));

// ---------- Service logs ----------

const LogBody = z.object({
  clientId: z.string(),
  serviceDate: zDay,
  service: z.string().trim().min(1),
  timeIn: z.string().regex(/^\d{2}:\d{2}$/, "Use a time like 08:00"),
  timeOut: z.string().regex(/^\d{2}:\d{2}$/, "Use a time like 16:00"),
  inPerson: z.boolean().default(true),
  evv: z.enum(["gps", "manual", "exempt"]).nullable().optional(),
  evvReason: zOptText,
  notes: z.string().trim().min(1),
  followUp: zOptText,
  staffId: z.string().optional(),
});

work.post("/logs", h(async (req) => {
  if (!userCan(req, "logs.submit")) throw forbidden();
  const b = parse(LogBody, req.body);
  const isOffice = userCan(req, "logs.review");
  const staffId = isOffice && b.staffId ? b.staffId : req.user!.staffId;
  if (!staffId) throw badRequest("Your account isn't linked to a staff record yet. Ask the administrator to link it.");
  if (b.serviceDate > today()) throw badRequest("You can't log a service for a future date");
  if (/personal supports|respite/i.test(b.service)) {
    if (!b.evv) throw badRequest(`${b.service} needs EVV. Choose how the visit was verified in iConnect.`);
    if (b.evv === "manual" && !b.evvReason) throw badRequest("A hand-entered EVV visit needs a written reason.");
  } else {
    b.evv = null;
    b.evvReason = null;
  }
  const [l] = await db.insert(schema.serviceLogs).values({ ...b, staffId, source: "portal" }).returning();
  await audit(req, "create", "service_log", l.id);
  return l;
}));

work.get("/logs", requireCap("logs.review"), h(async (req) => {
  const week = req.query.week ? weekStart(String(req.query.week)) : weekStart(today());
  const conds: SQL[] = [gte(schema.serviceLogs.serviceDate, week), lte(schema.serviceLogs.serviceDate, addDays(week, 6))];
  if (req.query.staffId) conds.push(eq(schema.serviceLogs.staffId, String(req.query.staffId)));
  return db.query.serviceLogs.findMany({
    where: and(...conds),
    with: { client: { columns: { id: true, code: true } }, staff: { columns: { id: true, firstName: true, lastName: true } }, corrections: true },
    orderBy: [asc(schema.serviceLogs.serviceDate), asc(schema.serviceLogs.timeIn)],
  });
}));

work.get("/logs/mine", h(async (req) => {
  if (!req.user?.staffId) return [];
  return db.query.serviceLogs.findMany({
    where: eq(schema.serviceLogs.staffId, req.user.staffId),
    with: { client: { columns: { code: true } }, corrections: true },
    orderBy: [desc(schema.serviceLogs.serviceDate)],
    limit: 40,
  });
}));

work.patch("/logs/:id", h(async (req) => {
  const l = await db.query.serviceLogs.findFirst({ where: eq(schema.serviceLogs.id, String(req.params.id)) });
  if (!l) throw notFound("Service log");
  const own = req.user!.staffId === l.staffId;
  if (!own && !userCan(req, "logs.review")) throw forbidden();
  const b = parse(LogBody.partial().omit({ staffId: true }), req.body);
  const [u] = await db.update(schema.serviceLogs).set(b).where(eq(schema.serviceLogs.id, l.id)).returning();
  await audit(req, "update", "service_log", l.id, { fields: Object.keys(b) });
  return u;
}));

// ---------- Weekly review and corrections ----------

work.get("/reviews", requireCap("logs.review"), h(async (req) => {
  const week = req.query.week ? weekStart(String(req.query.week)) : addDays(weekStart(today()), -7);
  const rows = await db.query.logReviews.findMany({
    where: eq(schema.logReviews.weekStart, week),
    with: { staff: { columns: { id: true, firstName: true, lastName: true } }, corrections: { with: { serviceLog: true } } },
    orderBy: [desc(schema.logReviews.status)],
  });
  return { week, reviews: rows };
}));

work.post("/reviews/run", requireCap("logs.review"), h(async (req) => {
  const b = parse(z.object({ week: zDay.optional(), staffId: z.string().optional() }), req.body);
  const week = b.week ? weekStart(b.week) : addDays(weekStart(today()), -7);
  const out = b.staffId ? await reviewStaffWeek(b.staffId, week) : await runWeeklyReview(week);
  await audit(req, "run_review", "log_review", null, { week });
  return out;
}));

work.get("/corrections/mine", h(async (req) => {
  if (!req.user?.staffId) return [];
  return db.query.corrections.findMany({
    where: and(eq(schema.corrections.staffId, req.user.staffId), inArray(schema.corrections.status, ["OPEN", "RESUBMITTED"])),
    with: { serviceLog: { with: { client: { columns: { code: true } } } } },
    orderBy: [desc(schema.corrections.createdAt)],
  });
}));

work.post("/corrections/:id/fixed", h(async (req) => {
  const c = await db.query.corrections.findFirst({ where: eq(schema.corrections.id, String(req.params.id)) });
  if (!c) throw notFound("Correction");
  if (c.staffId !== req.user!.staffId && !userCan(req, "logs.review")) throw forbidden();
  const b = parse(z.object({ reply: zOptText }), req.body);
  const [u] = await db.update(schema.corrections).set({ status: "RESUBMITTED", staffReply: b.reply }).where(eq(schema.corrections.id, c.id)).returning();
  await audit(req, "correction_fixed", "correction", c.id);
  return u;
}));

work.post("/corrections/:id/resolve", requireCap("logs.review"), h(async (req) => {
  const [c] = await db
    .update(schema.corrections)
    .set({ status: "RESOLVED", resolvedAt: new Date() })
    .where(eq(schema.corrections.id, String(req.params.id)))
    .returning();
  if (!c) throw notFound("Correction");
  if (c.logReviewId) await resolveIfDone(c.logReviewId);
  await audit(req, "correction_resolved", "correction", c.id);
  return c;
}));

work.post("/corrections/:id/reopen", requireCap("logs.review"), h(async (req) => {
  const [c] = await db.update(schema.corrections).set({ status: "OPEN", resolvedAt: null }).where(eq(schema.corrections.id, String(req.params.id))).returning();
  if (!c) throw notFound("Correction");
  if (c.logReviewId) await db.update(schema.logReviews).set({ status: "CORRECTIONS" }).where(eq(schema.logReviews.id, c.logReviewId));
  return c;
}));
