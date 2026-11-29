// Incidents: intake (portal form or the incidents mailbox), deadlines, AI-drafted APD form,
// owner review, and warnings before a deadline is missed.
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { ai, classifyIncident } from "./ai.js";
import { criticalOralDeadline, writtenIncidentDeadline } from "../lib/dates.js";
import { notifyRoles, ensureTask } from "./notify.js";
import { loadCandidates } from "./candidates.js";
import { ESCALATION_ROLES } from "../auth/permissions.js";
import { env } from "../env.js";
import dayjs from "dayjs";

export type NewIncident = {
  clientId: string | null;
  staffId: string | null;
  reportedBy: string;
  occurredAt: Date;
  severity?: "CRITICAL" | "REPORTABLE";
  category?: string;
  location?: string | null;
  description: string;
  actionsTaken?: string | null;
  receivedAt?: Date;
};

export async function createIncident(input: NewIncident) {
  const receivedAt = input.receivedAt ?? new Date();
  // When a category isn't given, classify from the description. Critical always wins when unsure.
  const auto = classifyIncident(input.description);
  const severity = input.severity ?? auto.severity;
  const category = input.category ?? auto.category;
  // APD clocks run from when the agency learns of the incident.
  const discovered = receivedAt;
  const [row] = await db
    .insert(schema.incidents)
    .values({
      clientId: input.clientId,
      staffId: input.staffId,
      reportedBy: input.reportedBy,
      occurredAt: input.occurredAt,
      receivedAt,
      severity,
      category,
      location: input.location ?? null,
      description: input.description,
      actionsTaken: input.actionsTaken ?? null,
      oralDeadline: severity === "CRITICAL" ? criticalOralDeadline(discovered) : null,
      writtenDeadline: writtenIncidentDeadline(discovered),
    })
    .returning();

  await draftIncident(row.id);

  const due = row.oralDeadline ?? row.writtenDeadline;
  await notifyRoles(
    ESCALATION_ROLES,
    severity === "CRITICAL" ? `CRITICAL incident: oral report to APD by ${dayjs(due).format("h:mm A")}` : `New incident: ${category}`,
    `${category}. The APD form is drafted and waiting for your review.`,
    `/incidents/${row.id}`,
  );
  await ensureTask({
    sourceKey: `incident:${row.id}:review`,
    title: `Review and send incident report (${severity === "CRITICAL" ? "critical" : "reportable"})`,
    description: category,
    tag: "Incidents",
    priority: severity === "CRITICAL" ? "URGENT" : "HIGH",
    dueDate: dayjs(row.writtenDeadline).format("YYYY-MM-DD"),
    link: `/incidents/${row.id}`,
  });
  return row;
}

export async function draftIncident(id: string) {
  const inc = await db.query.incidents.findFirst({
    where: eq(schema.incidents.id, id),
    with: { client: { with: { home: true } }, staff: true },
  });
  if (!inc) return null;
  const draft = await ai.draftIncident({
    agency: env.AGENCY_NAME,
    severity: inc.severity,
    category: inc.category,
    occurredAt: inc.occurredAt.toISOString(),
    location: inc.location,
    description: inc.description,
    actionsTaken: inc.actionsTaken,
    reportedBy: inc.reportedBy,
    client: inc.client
      ? {
          code: inc.client.code,
          name: `${inc.client.firstName} ${inc.client.lastName}`,
          dateOfBirth: inc.client.dateOfBirth,
          medicaidId: inc.client.medicaidId,
          home: inc.client.home ? `${inc.client.home.name}, ${inc.client.home.address}` : null,
        }
      : null,
    staff: inc.staff ? { name: `${inc.staff.firstName} ${inc.staff.lastName}`, title: inc.staff.title } : null,
    hotlineCalled: inc.hotlineCalled,
  });
  const [row] = await db
    .update(schema.incidents)
    .set({ draft, status: inc.status === "NEW" ? "DRAFTED" : inc.status })
    .where(eq(schema.incidents.id, id))
    .returning();
  return row;
}

/** Turns an email to the incidents mailbox into an incident. */
export async function processIncidentEmail(inboundId: string) {
  const m = await db.query.inboundEmails.findFirst({ where: eq(schema.inboundEmails.id, inboundId) });
  if (!m || m.processedAt) return null;
  try {
    const candidates = await loadCandidates();
    const p = await ai.parseIncidentEmail({
      from: m.fromAddress,
      subject: m.subject,
      body: m.body,
      receivedAt: m.receivedAt.toISOString(),
      candidates,
    });
    const inc = await createIncident({
      clientId: p.clientId,
      staffId: p.staffId,
      reportedBy: m.fromAddress,
      occurredAt: p.occurredAt ? new Date(p.occurredAt) : m.receivedAt,
      severity: p.severity,
      category: p.category,
      location: p.location,
      description: p.description || m.body,
      actionsTaken: p.actionsTaken,
      receivedAt: m.receivedAt,
    });
    await db
      .update(schema.inboundEmails)
      .set({ processedAt: new Date(), resultType: "incident", resultId: inc.id })
      .where(eq(schema.inboundEmails.id, m.id));
    return inc;
  } catch (e) {
    await db
      .update(schema.inboundEmails)
      .set({ processedAt: new Date(), error: String((e as Error).message) })
      .where(eq(schema.inboundEmails.id, m.id));
    await notifyRoles(ESCALATION_ROLES, "An incident email couldn't be read", m.subject, "/incidents");
    return null;
  }
}

/** Every few minutes: warn before an APD deadline passes, and flag missed ones. */
export async function runIncidentDeadlineChecks(nowAt = new Date()) {
  const open = await db
    .select()
    .from(schema.incidents)
    .where(and(inArray(schema.incidents.status, ["NEW", "DRAFTED", "IN_REVIEW"]), isNull(schema.incidents.sentToApdAt)));
  let warnings = 0;
  for (const i of open) {
    const checks: [Date | null, string][] = [
      [i.oralDeadline, "oral report"],
      [i.writtenDeadline, "written form"],
    ];
    for (const [deadline, label] of checks) {
      if (!deadline) continue;
      const mins = (deadline.getTime() - nowAt.getTime()) / 60000;
      const stage = mins < 0 ? "missed" : mins <= (label === "oral report" ? 20 : 240) ? "soon" : null;
      if (!stage) continue;
      const created = await ensureTask({
        sourceKey: `incident:${i.id}:${label}:${stage}`,
        title: stage === "missed" ? `APD ${label} deadline missed` : `APD ${label} due ${dayjs(deadline).format("h:mm A")}`,
        description: i.category,
        tag: "Incidents",
        priority: "URGENT",
        dueDate: dayjs(deadline).format("YYYY-MM-DD"),
        link: `/incidents/${i.id}`,
      });
      if (created) {
        warnings++;
        await notifyRoles(
          ESCALATION_ROLES,
          stage === "missed" ? `Missed: APD ${label} for an incident` : `Due soon: APD ${label} by ${dayjs(deadline).format("h:mm A")}`,
          i.category,
          `/incidents/${i.id}`,
        );
      }
    }
  }
  return { open: open.length, warnings };
}
