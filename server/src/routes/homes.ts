// Homes, rent periods, bills, the split and reimbursements.
import { Router } from "express";
import { z } from "zod";
import { eq, asc, desc, and } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { h, parse, notFound, zDay, zMoney, zPct, zOptText } from "../lib/http.js";
import { requireCap } from "../auth/session.js";
import { audit } from "../lib/audit.js";
import { computeSplit, loadPeriod } from "../services/rent.js";
import { monthStart, today } from "../lib/dates.js";
import { toCents, fromCents } from "../lib/money.js";
import { utilityKindEnum } from "../db/schema.js";

export const homes = Router();
// Only guard this router's own paths; router-level use() would otherwise run for every /api request.
homes.use(["/homes", "/rent"], requireCap("rent.read"));

const UtilityAccount = z.object({
  kind: z.enum(utilityKindEnum.enumValues),
  provider: z.string().trim().min(1),
  account: z.string().trim().optional(),
  billsByEmail: z.boolean().default(false),
  requestEmail: z.string().trim().optional(),
});
const HomeBody = z.object({
  name: z.string().trim().min(1),
  address: z.string().trim().min(1),
  landlordName: zOptText,
  landlordEmail: zOptText,
  rentPortalUrl: zOptText,
  monthlyRent: zMoney,
  utilityAccounts: z.array(UtilityAccount).default([]),
  agencySharePct: zPct.optional(),
  active: z.boolean().optional(),
});

homes.get("/homes", h(async () => {
  const rows = await db.query.homes.findMany({
    with: { clients: { columns: { id: true, code: true, rentSharePct: true, active: true } } },
    orderBy: [asc(schema.homes.name)],
  });
  return rows;
}));

homes.get("/homes/:id", h(async (req) => {
  const home = await db.query.homes.findFirst({
    where: eq(schema.homes.id, String(req.params.id)),
    with: {
      clients: true,
      rentPeriods: { orderBy: [desc(schema.rentPeriods.month)], limit: 12, with: { shares: true, bills: true } },
    },
  });
  if (!home) throw notFound("Home");
  return home;
}));

homes.post("/homes", requireCap("rent.write"), h(async (req) => {
  const [home] = await db.insert(schema.homes).values(parse(HomeBody, req.body)).returning();
  await audit(req, "create", "home", home.id);
  return home;
}));

homes.patch("/homes/:id", requireCap("rent.write"), h(async (req) => {
  const [home] = await db.update(schema.homes).set(parse(HomeBody.partial(), req.body)).where(eq(schema.homes.id, String(req.params.id))).returning();
  if (!home) throw notFound("Home");
  await audit(req, "update", "home", home.id);
  return home;
}));

/** Rent overview for a month: every home's period with totals and what's still open. */
homes.get("/rent", h(async (req) => {
  const month = monthStart(String(req.query.month ?? today()));
  const periods = await db.query.rentPeriods.findMany({
    where: eq(schema.rentPeriods.month, month),
    with: { home: true, bills: true, shares: { with: { email: true, client: { columns: { code: true } } } } },
  });
  return {
    month,
    periods: periods.map((p) => {
      const utilities = fromCents(p.bills.reduce((s, b) => s + toCents(b.amount), 0));
      const owed = p.shares.reduce((s, x) => s + toCents(x.amount), 0);
      const received = p.shares.reduce((s, x) => s + toCents(x.reimbursedAmount), 0);
      return {
        ...p,
        utilities,
        owed: fromCents(owed),
        received: fromCents(received),
        emailsAwaiting: p.shares.filter((s) => s.email?.status === "AWAITING_APPROVAL").length,
        outstanding: p.shares.filter((s) => !s.reimbursedAt).length,
      };
    }),
  };
}));

/** One home's month. Created on first open if the monthly job hasn't made it yet. */
homes.get("/homes/:id/month/:month", h(async (req) => {
  const homeId = String(req.params.id);
  const month = monthStart(String(req.params.month));
  let p = await db.query.rentPeriods.findFirst({ where: and(eq(schema.rentPeriods.homeId, homeId), eq(schema.rentPeriods.month, month)) });
  if (!p) {
    const home = await db.query.homes.findFirst({ where: eq(schema.homes.id, homeId) });
    if (!home) throw notFound("Home");
    [p] = await db.insert(schema.rentPeriods).values({ homeId, month, rentAmount: home.monthlyRent }).onConflictDoNothing().returning();
    p ??= (await db.query.rentPeriods.findFirst({ where: and(eq(schema.rentPeriods.homeId, homeId), eq(schema.rentPeriods.month, month)) }))!;
  }
  return loadPeriod(p.id);
}));

homes.patch("/rent/:periodId", requireCap("rent.write"), h(async (req) => {
  const b = parse(z.object({ rentAmount: zMoney.optional() }), req.body);
  const [p] = await db.update(schema.rentPeriods).set(b).where(eq(schema.rentPeriods.id, String(req.params.periodId))).returning();
  if (!p) throw notFound("Rent period");
  return loadPeriod(p.id);
}));

homes.post("/rent/:periodId/bills", requireCap("rent.write"), h(async (req) => {
  const b = parse(z.object({ kind: z.enum(utilityKindEnum.enumValues), provider: zOptText, amount: zMoney, fileUrl: zOptText }), req.body);
  await db.insert(schema.utilityBills).values({ ...b, rentPeriodId: String(req.params.periodId) });
  await audit(req, "create", "utility_bill", String(req.params.periodId));
  return loadPeriod(String(req.params.periodId));
}));

homes.delete("/rent/bills/:id", requireCap("rent.write"), h(async (req) => {
  const [bill] = await db.delete(schema.utilityBills).where(eq(schema.utilityBills.id, String(req.params.id))).returning();
  if (!bill) throw notFound("Bill");
  return loadPeriod(bill.rentPeriodId);
}));

homes.post("/rent/:periodId/split", requireCap("rent.write"), h(async (req) => {
  const out = await computeSplit(String(req.params.periodId));
  await audit(req, "split", "rent_period", String(req.params.periodId));
  return out;
}));

homes.post("/rent/:periodId/paid", requireCap("rent.write"), h(async (req) => {
  const b = parse(z.object({ reference: zOptText }), req.body);
  const [p] = await db
    .update(schema.rentPeriods)
    .set({ rentPaidAt: new Date(), rentPaidRef: b.reference })
    .where(eq(schema.rentPeriods.id, String(req.params.periodId)))
    .returning();
  if (!p) throw notFound("Rent period");
  await audit(req, "rent_paid", "rent_period", p.id);
  return loadPeriod(p.id);
}));

homes.post("/rent/shares/:id/reimbursed", requireCap("rent.write"), h(async (req) => {
  const b = parse(z.object({ amount: zMoney, date: zDay.optional() }), req.body);
  const [s] = await db
    .update(schema.rentShares)
    .set({ reimbursedAmount: b.amount, reimbursedAt: b.date ? new Date(`${b.date}T12:00:00`) : new Date() })
    .where(eq(schema.rentShares.id, String(req.params.id)))
    .returning();
  if (!s) throw notFound("Share");
  await audit(req, "reimbursed", "rent_share", s.id);
  return loadPeriod(s.rentPeriodId);
}));
