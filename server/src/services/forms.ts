// Plans and summaries: tasks appear before each one is due, the owner gives a quick update,
// the AI drafts the full form, the owner reviews and signs.
import { and, eq, gte, lte, desc } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { ai } from "./ai.js";
import { addDays, addMonths, today, formatDay, daysBetween } from "../lib/dates.js";
import { ensureTask } from "./notify.js";
import { env } from "../env.js";

const LABELS: Record<string, string> = {
  QUARTERLY_SUMMARY: "Quarterly Summary",
  IMPLEMENTATION_PLAN: "Implementation Plan",
  ANNUAL_MEDICAL: "Annual Medical Form",
  HOUSING_SURVEY: "Housing Survey",
  PERSON_CENTERED: "Person-Centered Questionnaire",
  OTHER: "Form",
};
export const formLabel = (k: string) => LABELS[k] ?? "Form";

/** Due dates for a client's support plan year: Q1, Q2, Q3 (doubles as the annual report), Q4, and the annual plan. */
export function planDueDates(planStart: string, todayIso: string) {
  // Move the plan year forward to the one that contains today.
  let start = planStart;
  while (addMonths(start, 12) <= todayIso) start = addMonths(start, 12);
  const out: { kind: "QUARTERLY_SUMMARY" | "IMPLEMENTATION_PLAN"; due: string; label: string }[] = [];
  for (let q = 1; q <= 4; q++) {
    out.push({ kind: "QUARTERLY_SUMMARY", due: addDays(addMonths(start, 3 * q), -1), label: q === 3 ? `Q3 (annual report)` : `Q${q}` });
  }
  out.push({ kind: "IMPLEMENTATION_PLAN", due: addMonths(start, 12), label: "annual renewal" });
  return out;
}

/** Daily: create form tasks that fall due in the next 30 days. */
export async function ensureUpcomingForms(todayIso = today(), lookaheadDays = 30) {
  const clients = await db.select().from(schema.clients).where(eq(schema.clients.active, true));
  const admin = await db.query.users.findFirst({ where: eq(schema.users.role, "ADMIN") });
  let created = 0;
  for (const c of clients) {
    if (!c.supportPlanStart) continue;
    for (const d of planDueDates(c.supportPlanStart, todayIso)) {
      const left = daysBetween(todayIso, d.due);
      if (left < 0 || left > lookaheadDays) continue;
      const exists = await db.query.formTasks.findFirst({
        where: and(eq(schema.formTasks.clientId, c.id), eq(schema.formTasks.kind, d.kind), eq(schema.formTasks.dueDate, d.due)),
      });
      if (exists) continue;
      const [f] = await db
        .insert(schema.formTasks)
        .values({
          clientId: c.id,
          kind: d.kind,
          title: `${formLabel(d.kind)} ${d.label}: ${c.code}`,
          dueDate: d.due,
          assigneeId: admin?.id ?? null,
        })
        .returning();
      await ensureTask({
        sourceKey: `form:${f.id}`,
        title: `Give your update for ${f.title}`,
        description: `Due ${formatDay(d.due)}. Add a quick update and the form will be drafted for you.`,
        tag: "Clients",
        dueDate: d.due,
        assigneeId: admin?.id ?? null,
        link: `/forms/${f.id}`,
      });
      created++;
    }
  }
  return { created };
}

export async function draftForm(formId: string) {
  const f = await db.query.formTasks.findFirst({
    where: eq(schema.formTasks.id, formId),
    with: { client: { with: { home: true } } },
  });
  if (!f) throw new Error("Form not found");
  const since = addMonths(f.dueDate, -3);
  const logs = await db
    .select()
    .from(schema.serviceLogs)
    .where(and(eq(schema.serviceLogs.clientId, f.clientId), gte(schema.serviceLogs.serviceDate, since), lte(schema.serviceLogs.serviceDate, f.dueDate)))
    .orderBy(desc(schema.serviceLogs.serviceDate))
    .limit(20);
  const c = f.client;
  const draft = await ai.draftForm({
    kind: f.kind,
    title: formLabel(f.kind),
    agency: env.AGENCY_NAME,
    client: {
      code: c.code,
      name: `${c.firstName} ${c.lastName}`,
      dateOfBirth: c.dateOfBirth,
      medicaidId: c.medicaidId,
      services: c.services,
      goals: c.goals,
      home: c.home ? `${c.home.name}, ${c.home.address}` : null,
      supportCoordinator: c.supportCoordinatorName,
    },
    ownerUpdate: f.ownerUpdate ?? "",
    recentLogs: logs.map((l) => ({ date: l.serviceDate, service: l.service, notes: l.notes })),
    periodLabel: `${formatDay(since)} to ${formatDay(f.dueDate)}`,
  });
  const [row] = await db
    .update(schema.formTasks)
    .set({ draft, status: "DRAFTED" })
    .where(eq(schema.formTasks.id, formId))
    .returning();
  return row;
}
