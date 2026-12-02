// Recurring office work: SA renewals, monthly reporting to support coordinators, QA reviews.
import { and, eq, isNull, lte, gte } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { addDays, today, formatDay, formatMonth, monthStart } from "../lib/dates.js";
import { ensureTask, notifyRoles } from "./notify.js";
import dayjs from "dayjs";

/** Daily: Service Authorizations ending in the next 30 days. */
export async function runAuthorizationChecks(todayIso = today()) {
  const soon = addDays(todayIso, 30);
  const rows = await db.query.serviceAuthorizations.findMany({
    where: and(isNull(schema.serviceAuthorizations.remindedAt), gte(schema.serviceAuthorizations.endDate, todayIso), lte(schema.serviceAuthorizations.endDate, soon)),
    with: { client: true },
  });
  for (const a of rows) {
    await ensureTask({
      sourceKey: `sa:${a.id}:renew`,
      title: `SA ends ${formatDay(a.endDate)}: ${a.service} for ${a.client.code}`,
      description: "Contact the Waiver Support Coordinator about the new Service Authorization so services and billing don't stop.",
      tag: "Clients",
      priority: "HIGH",
      dueDate: addDays(a.endDate, -14),
      link: `/clients/${a.clientId}`,
    });
    await notifyRoles(["ADMIN", "BILLING"], `SA ending soon for ${a.client.code}`, `${a.service} ends ${formatDay(a.endDate)}.`, `/clients/${a.clientId}`);
    await db.update(schema.serviceAuthorizations).set({ remindedAt: new Date() }).where(eq(schema.serviceAuthorizations.id, a.id));
  }
  return { reminded: rows.length };
}

/** On the 1st of each month: monthly office tasks and QA reviews. */
export async function runMonthlyTasks(todayIso = today()) {
  const month = monthStart(todayIso);
  const label = formatMonth(month);
  const prev = formatMonth(dayjs(month).subtract(1, "month").format("YYYY-MM-DD"));
  const fifth = `${month.slice(0, 8)}05`;
  await ensureTask({
    sourceKey: `monthly:${month}:wsc-logs`,
    title: `Send ${prev} service logs to support coordinators`,
    description: "Send each client's service logs to their Waiver Support Coordinator and confirm they're uploaded in iConnect under Service Provider Supporting Documentation.",
    tag: "Compliance",
    priority: "HIGH",
    dueDate: fifth,
    link: "/clients",
  });
  // Policy and Procedure manual: a fire drill and safety equipment check at every home, every month.
  const homes = await db.select().from(schema.homes).where(eq(schema.homes.active, true));
  for (const h of homes) {
    await ensureTask({
      sourceKey: `monthly:${month}:fire-drill:${h.id}`,
      title: `Fire drill and safety check: ${h.name}`,
      description: "Run the monthly fire drill, check smoke detectors and the fire extinguisher, and fill in the Monthly Fire Drill Safety Equipment Form. Save it in the home's folder.",
      tag: "Homes",
      dueDate: addDays(month, 20),
      link: `/homes/${h.id}`,
    });
  }
  const insertQA = async (kind: "MONTHLY_SAMPLE" | "QUARTERLY_FILE_REVIEW" | "SOP_REVIEW", title: string, due: string, key: string) => {
    await db.insert(schema.qaReviews).values({ kind, title, dueDate: due, sourceKey: key }).onConflictDoNothing();
  };
  await insertQA("MONTHLY_SAMPLE", `Random QA sample for ${label}`, addDays(month, 14), `qa:${month}:sample`);
  const m = dayjs(month).month(); // 0-based
  if (m % 3 === 0) await insertQA("QUARTERLY_FILE_REVIEW", `Quarterly file review and trend report (${label})`, addDays(month, 27), `qa:${month}:quarterly`);
  if (m === 0) await insertQA("SOP_REVIEW", `Annual review of every SOP (${dayjs(month).year()})`, addDays(month, 60), `qa:${month}:sop`);
  return { month };
}
