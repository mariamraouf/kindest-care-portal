import dayjs from "dayjs";
// Weekly log review: every staff member's service logs are checked against the client's goals and
// Service Authorizations. Staff get exact corrections; the owner gets a short summary.
import { and, eq, gte, lte, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { ai, type LogForReview } from "./ai.js";
import { addDays, weekStart, today, formatDay } from "../lib/dates.js";
import { notifyUsers, notifyRoles, userForStaff } from "./notify.js";
import { queueEmail } from "./email.js";
import { env } from "../env.js";

export async function reviewStaffWeek(staffId: string, week: string) {
  const s = await db.query.staff.findFirst({ where: eq(schema.staff.id, staffId) });
  if (!s) throw new Error("Staff not found");
  const end = addDays(week, 6);
  const logs = await db.query.serviceLogs.findMany({
    where: and(eq(schema.serviceLogs.staffId, staffId), gte(schema.serviceLogs.serviceDate, week), lte(schema.serviceLogs.serviceDate, end)),
    with: { client: { with: { authorizations: true } } },
  });
  const input: LogForReview[] = logs.map((l) => ({
    id: l.id,
    date: l.serviceDate,
    service: l.service,
    timeIn: l.timeIn,
    timeOut: l.timeOut,
    notes: l.notes,
    clientCode: l.client.code,
    clientGoals: l.client.goals,
    // Only an approved SA counts. Pending, on hold or expired is a stop-work condition (SOP-ADM-003).
    authorized: l.client.authorizations.filter((a) => a.iconnectStatus.toLowerCase() === "approved").map((a) => ({ service: a.service, startDate: a.startDate, endDate: a.endDate })),
  }));
  const result = await ai.reviewWeek({ staffName: `${s.firstName} ${s.lastName}`, logs: input });
  // EVV (SOP-ADM-004): Personal Supports and Respite must be started and ended in iConnect EVV with GPS.
  // A manual entry needs a written reason before billing. Checked by rule, whatever the AI says.
  for (const l of logs) {
    if (!/personal supports|respite/i.test(l.service)) continue;
    const when = `${dayjs(l.serviceDate).format("ddd MMM D")}, ${l.client.code}`;
    if (!l.evv) result.issues.push({ logId: l.id, issue: `${when}: ${l.service} needs EVV. Say whether it was started and ended in iConnect EVV with GPS, or entered by hand.` });
    else if (l.evv === "manual" && !(l.evvReason ?? "").trim()) result.issues.push({ logId: l.id, issue: `${when}: the EVV visit was entered by hand. Add the written reason (for example, no signal) so it can be billed.` });
  }
  const status = result.issues.length ? "CORRECTIONS" : "CLEAN";

  const [review] = await db
    .insert(schema.logReviews)
    .values({ staffId, weekStart: week, status, logCount: logs.length, summary: result.summary, reviewedAt: new Date() })
    .onConflictDoUpdate({
      target: [schema.logReviews.staffId, schema.logReviews.weekStart],
      set: { status, logCount: logs.length, summary: result.summary, reviewedAt: new Date() },
    })
    .returning();

  // Replace open corrections from an earlier run of the same week; keep ones staff already answered.
  await db
    .delete(schema.corrections)
    .where(and(eq(schema.corrections.logReviewId, review.id), eq(schema.corrections.status, "OPEN")));
  const validIds = new Set(logs.map((l) => l.id));
  if (result.issues.length) {
    await db.insert(schema.corrections).values(
      result.issues.map((i) => ({
        logReviewId: review.id,
        serviceLogId: i.logId && validIds.has(i.logId) ? i.logId : null,
        staffId,
        issue: i.issue,
      })),
    );
    const u = await userForStaff(staffId);
    if (u) await notifyUsers([u.id], `${result.issues.length} service log${result.issues.length > 1 ? "s" : ""} need fixing`, "These can't be billed until they're corrected.", "/me");
    if (s.email) {
      await queueEmail({
        to: s.email,
        subject: `Service logs to fix for the week of ${formatDay(week)}`,
        body:
          `Hi ${s.firstName},\n\nThese logs from the week of ${formatDay(week)} need fixing before we can bill for them:\n\n` +
          result.issues.map((i) => `- ${i.issue}`).join("\n") +
          `\n\nPlease correct them in iConnect and mark each one as fixed in the portal. We can't bill, and you can't be paid, for these services until they're done.\n\nThank you,\n${env.AGENCY_NAME}`,
        purpose: "correction_request",
        needsApproval: false,
        relatedType: "log_review",
        relatedId: review.id,
      });
    }
  }
  return { review, issues: result.issues.length };
}

/** Monday morning: review last week for every active staff member, then tell the owner. */
export async function runWeeklyReview(week = addDays(weekStart(today()), -7)) {
  const staffList = await db.select().from(schema.staff).where(eq(schema.staff.active, true));
  let clean = 0;
  let withIssues = 0;
  for (const s of staffList) {
    const logs = await db
      .select({ id: schema.serviceLogs.id })
      .from(schema.serviceLogs)
      .where(and(eq(schema.serviceLogs.staffId, s.id), gte(schema.serviceLogs.serviceDate, week), lte(schema.serviceLogs.serviceDate, addDays(week, 6))))
      .limit(1);
    if (!logs.length) continue; // nothing to review for this person this week
    const r = await reviewStaffWeek(s.id, week);
    if (r.review.logCount === 0) continue;
    if (r.issues) withIssues++;
    else clean++;
  }
  await notifyRoles(
    ["ADMIN", "COMPLIANCE"],
    `Log review for the week of ${formatDay(week)}`,
    `${clean} staff clean, ${withIssues} with corrections waiting.`,
    `/log-review?week=${week}`,
  );
  return { week, clean, withIssues };
}

/** Staff marks a correction as fixed; once every correction in the week is resolved, the week is resolved. */
export async function resolveIfDone(logReviewId: string) {
  const open = await db
    .select()
    .from(schema.corrections)
    .where(and(eq(schema.corrections.logReviewId, logReviewId), inArray(schema.corrections.status, ["OPEN", "RESUBMITTED"])));
  if (!open.length) {
    await db.update(schema.logReviews).set({ status: "RESOLVED" }).where(eq(schema.logReviews.id, logReviewId));
  }
}
