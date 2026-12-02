// The portal's clock. Times are in the agency's time zone.
import cron from "node-cron";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { TZ } from "../lib/dates.js";
import { runDocumentChecks } from "../services/documents.js";
import { runIncidentDeadlineChecks, processIncidentEmail } from "../services/incidents.js";
import { ensureMonth, runReimbursementFollowUps } from "../services/rent.js";
import { runWeeklyReview } from "../services/logReview.js";
import { ensureUpcomingForms } from "../services/forms.js";
import { runAuthorizationChecks, runMonthlyTasks } from "../services/recurring.js";
import { sendApprovedEmails } from "../services/email.js";
import { runDocumentInbox } from "../services/documentInbox.js";
import { isNull, and } from "drizzle-orm";

export const JOBS = {
  daily: async () => ({
    documents: await runDocumentChecks(),
    authorizations: await runAuthorizationChecks(),
    forms: await ensureUpcomingForms(),
    reimbursements: await runReimbursementFollowUps(),
  }),
  monthly: async () => ({ rent: await ensureMonth(), tasks: await runMonthlyTasks() }),
  weeklyReview: async () => runWeeklyReview(),
  incidents: async () => {
    const pending = await db
      .select()
      .from(schema.inboundEmails)
      .where(and(eq(schema.inboundEmails.mailbox, "incidents"), isNull(schema.inboundEmails.processedAt)));
    for (const p of pending) await processIncidentEmail(p.id);
    return runIncidentDeadlineChecks();
  },
  emails: async () => sendApprovedEmails(),
  documentInbox: async () => runDocumentInbox(),
} as const;
export type JobName = keyof typeof JOBS;

const running = new Set<string>();

export async function runJob(name: JobName) {
  if (running.has(name)) return { skipped: "already running" };
  running.add(name);
  const [run] = await db.insert(schema.jobRuns).values({ job: name }).returning();
  try {
    const result = (await JOBS[name]()) as Record<string, unknown>;
    await db.update(schema.jobRuns).set({ finishedAt: new Date(), result }).where(eq(schema.jobRuns.id, run.id));
    return result;
  } catch (e) {
    const result = { error: String((e as Error).message) };
    await db.update(schema.jobRuns).set({ finishedAt: new Date(), result }).where(eq(schema.jobRuns.id, run.id));
    console.error(`job ${name} failed`, e);
    return result;
  } finally {
    running.delete(name);
  }
}

export function startScheduler() {
  const opts = { timezone: TZ };
  cron.schedule("0 7 * * *", () => void runJob("daily"), opts); // 7:00 every day
  cron.schedule("15 6 1 * *", () => void runJob("monthly"), opts); // 6:15 on the 1st
  cron.schedule("0 6 * * 1", () => void runJob("weeklyReview"), opts); // 6:00 every Monday
  cron.schedule("*/5 * * * *", () => void runJob("incidents"), opts); // every 5 minutes
  cron.schedule("* * * * *", () => void runJob("emails"), opts); // every minute
  cron.schedule("*/10 * * * *", () => void runJob("documentInbox"), opts); // every 10 minutes
  console.log(`Scheduler running (${TZ}).`);
}
