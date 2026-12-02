// Clients, staff, Service Authorizations.
import { Router } from "express";
import { z } from "zod";
import { eq, asc, desc, and, ilike, or, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { h, parse, notFound, zOptDay, zDay, zOptText, zPct, zMoney, forbidden } from "../lib/http.js";
import { requireCap, userCan } from "../auth/session.js";
import { audit } from "../lib/audit.js";
import { daysLeft, effectiveExpiry } from "../lib/docStatus.js";
import { today, addBusinessDays, addMonths } from "../lib/dates.js";
import { ensureTask } from "../services/notify.js";

export const people = Router();

const withDocExtras = <T extends { type: { reminderDays: number; urgentDays: number; validityMonths: number | null }; expiryDate: string | null; issueDate: string | null }>(docs: T[]) => {
  const t = today();
  return docs.map((d) => ({ ...d, daysLeft: daysLeft(d, d.type, t), effectiveExpiry: effectiveExpiry(d, d.type) }));
};

// ---------- Clients ----------

const ClientBody = z.object({
  code: z.string().trim().min(2).max(12).transform((s) => s.toUpperCase()),
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  dateOfBirth: zOptDay,
  medicaidId: zOptText,
  services: z.array(z.string()).default([]),
  homeId: z.string().nullable().optional(),
  supportCoordinatorName: zOptText,
  supportCoordinatorEmail: zOptText,
  repPayeeName: zOptText,
  repPayeeEmail: zOptText,
  supportPlanStart: zOptDay,
  supportPlanEnd: zOptDay,
  rentSharePct: zPct.optional(),
  goals: zOptText,
  active: z.boolean().optional(),
  notes: zOptText,
});

people.get("/clients", requireCap("clients.read"), h(async (req) => {
  const q = String(req.query.q ?? "").trim();
  const showInactive = req.query.all === "1";
  const where = and(
    showInactive ? undefined : eq(schema.clients.active, true),
    q ? or(ilike(schema.clients.code, `%${q}%`), ilike(schema.clients.firstName, `%${q}%`), ilike(schema.clients.lastName, `%${q}%`)) : undefined,
  );
  const rows = await db.query.clients.findMany({ where, with: { home: true }, orderBy: [asc(schema.clients.code)] });
  const attention = await db
    .select({ clientId: schema.documents.clientId, n: sql<number>`count(*)::int` })
    .from(schema.documents)
    .where(inArray(schema.documents.status, ["EXPIRED", "URGENT", "EXPIRING"]))
    .groupBy(schema.documents.clientId);
  const map = new Map(attention.map((a) => [a.clientId, a.n]));
  return rows.map((c) => ({ ...c, docsNeedingAttention: map.get(c.id) ?? 0 }));
}));

people.get("/clients/:id", requireCap("clients.read"), h(async (req) => {
  const id = String(req.params.id);
  const c = await db.query.clients.findFirst({
    where: eq(schema.clients.id, id),
    with: {
      home: true,
      documents: { with: { type: true }, orderBy: [desc(schema.documents.createdAt)] },
      authorizations: { orderBy: [desc(schema.serviceAuthorizations.endDate)] },
      forms: { orderBy: [desc(schema.formTasks.dueDate)] },
      incidents: { orderBy: [desc(schema.incidents.occurredAt)] },
    },
  });
  if (!c) throw notFound("Client");
  await audit(req, "view", "client", id);
  return { ...c, documents: withDocExtras(c.documents) };
}));

people.post("/clients", requireCap("clients.write"), h(async (req) => {
  const b = parse(ClientBody, req.body);
  const [c] = await db.insert(schema.clients).values(b).returning();
  await audit(req, "create", "client", c.id);
  return c;
}));

people.patch("/clients/:id", requireCap("clients.write"), h(async (req) => {
  const b = parse(ClientBody.partial(), req.body);
  const [c] = await db.update(schema.clients).set(b).where(eq(schema.clients.id, String(req.params.id))).returning();
  if (!c) throw notFound("Client");
  await audit(req, "update", "client", c.id, { fields: Object.keys(b) });
  return c;
}));

// ---------- Service Authorizations ----------

const SABody = z.object({
  service: z.string().trim().min(1),
  startDate: zDay,
  endDate: zDay,
  units: z.coerce.number().int().nullable().optional(),
  rate: zMoney.nullable().optional(),
  iconnectStatus: z.string().default("Approved"),
  rateCategory: zOptText,
  notes: zOptText,
});

people.post("/clients/:id/authorizations", requireCap("authorizations.write"), h(async (req) => {
  const b = parse(SABody, req.body);
  const [a] = await db.insert(schema.serviceAuthorizations).values({ ...b, clientId: String(req.params.id) }).returning();
  await audit(req, "create", "authorization", a.id);
  return a;
}));

people.patch("/authorizations/:id", requireCap("authorizations.write"), h(async (req) => {
  const b = parse(SABody.partial(), req.body);
  const [a] = await db
    .update(schema.serviceAuthorizations)
    .set({ ...b, ...(b.endDate ? { remindedAt: null } : {}) })
    .where(eq(schema.serviceAuthorizations.id, String(req.params.id)))
    .returning();
  if (!a) throw notFound("Authorization");
  await audit(req, "update", "authorization", a.id);
  return a;
}));

people.delete("/authorizations/:id", requireCap("authorizations.write"), h(async (req) => {
  const cur = await db.query.serviceAuthorizations.findFirst({ where: eq(schema.serviceAuthorizations.id, String(req.params.id)) });
  if (!cur) throw notFound("Service Authorization");
  // Kept 5 years with the billing records (SOP-ADM-010).
  await db.insert(schema.archivedRecords).values({ entity: "authorization", entityId: cur.id, data: cur, removedById: req.user!.id, keepUntil: addMonths(today(), 60) });
  await db.delete(schema.serviceAuthorizations).where(eq(schema.serviceAuthorizations.id, String(req.params.id)));
  await audit(req, "delete", "authorization", String(req.params.id));
  return { ok: true };
}));

// ---------- Staff ----------

const StaffBody = z.object({
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  title: z.string().trim().default("Direct Care Provider"),
  email: zOptText,
  phone: zOptText,
  hireDate: zOptDay,
  level2ScreenedOn: zOptDay,
  active: z.boolean().optional(),
  notes: zOptText,
});

people.get("/staff", h(async (req) => {
  if (!userCan(req, "staff.read") && !userCan(req, "logs.review")) throw forbidden();
  const rows = await db.query.staff.findMany({
    where: req.query.all === "1" ? undefined : eq(schema.staff.active, true),
    orderBy: [asc(schema.staff.lastName)],
    with: { user: { columns: { id: true, email: true, role: true } } },
  });
  const attention = await db
    .select({ staffId: schema.documents.staffId, n: sql<number>`count(*)::int` })
    .from(schema.documents)
    .where(inArray(schema.documents.status, ["EXPIRED", "URGENT", "EXPIRING"]))
    .groupBy(schema.documents.staffId);
  const openCorr = await db
    .select({ staffId: schema.corrections.staffId, n: sql<number>`count(*)::int` })
    .from(schema.corrections)
    .where(eq(schema.corrections.status, "OPEN"))
    .groupBy(schema.corrections.staffId);
  const a = new Map(attention.map((x) => [x.staffId, x.n]));
  const c = new Map(openCorr.map((x) => [x.staffId, x.n]));
  return rows.map((s) => ({ ...s, docsNeedingAttention: a.get(s.id) ?? 0, openCorrections: c.get(s.id) ?? 0 }));
}));

people.get("/staff/:id", requireCap("staff.read"), h(async (req) => {
  const id = String(req.params.id);
  const s = await db.query.staff.findFirst({
    where: eq(schema.staff.id, id),
    with: {
      user: { columns: { id: true, email: true, role: true, lastLoginAt: true } },
      documents: { with: { type: true }, orderBy: [desc(schema.documents.createdAt)] },
      corrections: { orderBy: [desc(schema.corrections.createdAt)], limit: 30 },
      serviceLogs: { with: { client: { columns: { code: true } } }, orderBy: [desc(schema.serviceLogs.serviceDate)], limit: 20 },
    },
  });
  if (!s) throw notFound("Staff member");
  await audit(req, "view", "staff", id);
  return { ...s, documents: withDocExtras(s.documents) };
}));

people.post("/staff", requireCap("staff.write"), h(async (req) => {
  const b = parse(StaffBody, req.body);
  const [s] = await db.insert(schema.staff).values(b).returning();
  await audit(req, "create", "staff", s.id);
  // SOP-ADM-008: report new employment in the Clearinghouse within 10 business days.
  await ensureTask({
    sourceKey: `clearinghouse:${s.id}:hired`,
    title: `Add ${s.firstName} ${s.lastName} to the Clearinghouse roster`,
    description: "Report the new employment in the Care Provider Background Screening Clearinghouse within 10 business days. Make sure Level 2 screening is cleared (not pending) before they start.",
    tag: "Staff",
    priority: "HIGH",
    dueDate: addBusinessDays(s.hireDate ?? today(), 10),
    link: `/staff/${s.id}`,
  });
  return s;
}));

people.patch("/staff/:id", requireCap("staff.write"), h(async (req) => {
  const b = parse(StaffBody.partial(), req.body);
  const before = await db.query.staff.findFirst({ where: eq(schema.staff.id, String(req.params.id)) });
  const [s] = await db.update(schema.staff).set(b).where(eq(schema.staff.id, String(req.params.id))).returning();
  if (!s) throw notFound("Staff member");
  if (before?.active && b.active === false) {
    // SOP-ADM-008: employment-status changes go to the Clearinghouse within 10 business days.
    await ensureTask({
      sourceKey: `clearinghouse:${s.id}:left:${today()}`,
      title: `Update the Clearinghouse: ${s.firstName} ${s.lastName} has left`,
      description: "Report the change in employment status in the Clearinghouse within 10 business days. Turn off their portal and iConnect access.",
      tag: "Staff",
      priority: "HIGH",
      dueDate: addBusinessDays(today(), 10),
      link: `/staff/${s.id}`,
    });
  }
  await audit(req, "update", "staff", s.id, { fields: Object.keys(b) });
  return s;
}));
