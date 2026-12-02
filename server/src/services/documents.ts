// Document tracking: statuses on the expiry ladder, reminders to staff, escalation to the owner,
// "not cleared to work" when a blocking document expires, and renewals.
import { and, eq, isNull, ne, inArray, desc } from "drizzle-orm";
import dayjs from "dayjs";
import { db, schema } from "../db/index.js";
import { statusFor, reminderDue, effectiveExpiry, daysLeft } from "../lib/docStatus.js";
import { today, formatDay, addDays } from "../lib/dates.js";
import { notifyRoles, notifyUsers, ensureTask, userForStaff } from "./notify.js";
import { queueEmail } from "./email.js";
import { ESCALATION_ROLES } from "../auth/permissions.js";
import { env } from "../env.js";

export function suggestedFileName(opts: {
  personKind: "CLIENT" | "STAFF";
  clientCode?: string | null;
  staffName?: { first: string; last: string } | null;
  typeCode: string;
  date: string | null; // issue or expiry
  ext?: string;
}) {
  const who =
    opts.personKind === "CLIENT"
      ? (opts.clientCode ?? "CLIENT")
      : opts.staffName
        ? `${opts.staffName.last.replace(/\W+/g, "")}${opts.staffName.first.charAt(0)}`
        : "STAFF";
  const d = opts.date ? dayjs(opts.date).format("MM-DD-YYYY") : "NODATE";
  return `${who}_${opts.typeCode}_${d}${opts.ext ?? ".pdf"}`;
}

/** Marks older copies of the same document as renewed once a newer copy is added. */
export async function linkRenewal(docId: string) {
  const doc = await db.query.documents.findFirst({ where: eq(schema.documents.id, docId), with: { type: true } });
  if (!doc) return;
  const owner = doc.clientId ? eq(schema.documents.clientId, doc.clientId) : doc.staffId ? eq(schema.documents.staffId, doc.staffId) : null;
  if (!owner) return;
  const older = await db
    .select()
    .from(schema.documents)
    .where(and(eq(schema.documents.typeId, doc.typeId), owner, ne(schema.documents.id, doc.id), isNull(schema.documents.renewedById)));
  const myExp = effectiveExpiry(doc, doc.type) ?? "9999-12-31";
  for (const o of older) {
    const theirExp = effectiveExpiry(o, doc.type) ?? "0000-01-01";
    if (theirExp <= myExp) {
      await db.update(schema.documents).set({ renewedById: doc.id, status: "RENEWED" }).where(eq(schema.documents.id, o.id));
    }
  }
}

/**
 * Daily: recompute every document's status, send reminders, escalate, and update who is cleared to work.
 * Safe to run many times a day.
 */
export async function runDocumentChecks(todayIso = today(), nowAt = new Date()) {
  const docs = await db.query.documents.findMany({
    with: { type: true, client: true, staff: true },
  });
  let changed = 0;
  let reminders = 0;
  let escalations = 0;

  for (const d of docs) {
    const status = statusFor(d, d.type, todayIso);
    const left = daysLeft(d, d.type, todayIso);
    const exp = effectiveExpiry(d, d.type);
    const statusChanged = status !== d.status;
    if (statusChanged) {
      await db.update(schema.documents).set({ status }).where(eq(schema.documents.id, d.id));
      changed++;
    }
    if (!reminderDue(status, d.lastReminderAt, nowAt)) continue;

    const whoName = d.staff ? `${d.staff.firstName} ${d.staff.lastName}` : d.client ? d.client.code : "";
    const when = left === null ? "" : left < 0 ? `expired on ${formatDay(exp)}` : `expires on ${formatDay(exp)} (${left} days)`;
    const link = d.staffId ? `/staff/${d.staffId}` : d.clientId ? `/clients/${d.clientId}` : "/documents";

    // Staff documents: remind the staff member directly.
    if (d.staff) {
      const u = await userForStaff(d.staff.id);
      if (u) await notifyUsers([u.id], `Your ${d.type.name} ${when}`, "Please send the renewed copy to the office.", "/me");
      if (d.staff.email) {
        await queueEmail({
          to: d.staff.email,
          subject: status === "EXPIRED" ? `Action needed: your ${d.type.name} has expired` : `Reminder: your ${d.type.name} ${when}`,
          body:
            `Hi ${d.staff.firstName},\n\nYour ${d.type.name} ${when}. ` +
            (status === "EXPIRED" && d.type.blocksWork
              ? "Until we have a current copy you can't be scheduled for shifts that need it.\n\n"
              : "Please send us the renewed copy as soon as you have it.\n\n") +
            `You can upload it in the portal or reply to this email with a photo.\n\nThank you,\n${env.AGENCY_NAME}`,
          purpose: "staff_reminder",
          needsApproval: false,
          relatedType: "document",
          relatedId: d.id,
        });
      }
      reminders++;
    }

    // Client documents: a task for the office to get it renewed.
    if (d.client) {
      await ensureTask({
        sourceKey: `doc:${d.id}:${status}`,
        title: `Renew ${d.type.name} for ${d.client.code}`,
        description: `${d.type.name} ${when}.`,
        tag: "Clients",
        priority: status === "EXPIRED" ? "URGENT" : status === "URGENT" ? "HIGH" : "NORMAL",
        dueDate: exp,
        link,
      });
      reminders++;
    }

    // Escalate to the owner when it becomes urgent or expires (once per status change).
    if (statusChanged && (status === "URGENT" || status === "EXPIRED")) {
      await notifyRoles(
        ESCALATION_ROLES,
        `${status === "EXPIRED" ? "Expired" : "Urgent"}: ${d.type.name} for ${whoName}`,
        when,
        link,
      );
      escalations++;
    }

    await db
      .update(schema.documents)
      .set({ lastReminderAt: nowAt, reminderCount: d.reminderCount + 1 })
      .where(eq(schema.documents.id, d.id));
  }

  // Cleared to work: no expired, un-renewed document of a type that blocks work.
  const staffList = await db.select().from(schema.staff).where(eq(schema.staff.active, true));
  const blocking = await db
    .select({ staffId: schema.documents.staffId })
    .from(schema.documents)
    .innerJoin(schema.documentTypes, eq(schema.documents.typeId, schema.documentTypes.id))
    .where(and(eq(schema.documents.status, "EXPIRED"), eq(schema.documentTypes.blocksWork, true), isNull(schema.documents.renewedById)));
  const blocked = new Set(blocking.map((b) => b.staffId));

  // Required documents and training that aren't on file at all (SOP-ADM-008 and 009), counted from the hire date.
  const missing = await missingRequiredDocuments(todayIso, staffList);
  let missingTasks = 0;
  for (const m of missing) {
    if (m.items.some((i) => i.overdue && i.blocksWork)) blocked.add(m.staff.id);
    const overdue = m.items.filter((i) => i.overdue);
    const soon = m.items.filter((i) => !i.overdue && i.dueSoon);
    if (!overdue.length && !soon.length) continue;
    const name = `${m.staff.firstName} ${m.staff.lastName}`;
    const list = [...overdue, ...soon].map((i) => `- ${i.name}: ${i.overdue ? "overdue since" : "due"} ${formatDay(i.dueOn)}${i.rule ? ` (${i.rule})` : ""}`).join("\n");
    const task = await ensureTask({
      sourceKey: `missing:${m.staff.id}:${[...overdue, ...soon].map((i) => i.code).sort().join(",")}`,
      title: `${name} is missing ${overdue.length + soon.length} required document${overdue.length + soon.length === 1 ? "" : "s"}`,
      description: `Not on file yet:\n${list}`,
      tag: "Staff",
      priority: overdue.some((i) => i.blocksWork) ? "URGENT" : overdue.length ? "HIGH" : "NORMAL",
      dueDate: [...overdue, ...soon].map((i) => i.dueOn).sort()[0],
      link: `/staff/${m.staff.id}`,
    });
    if (task) {
      missingTasks++;
      const u = await userForStaff(m.staff.id);
      if (u) await notifyUsers([u.id], `Please send the office: ${[...overdue, ...soon].map((i) => i.name).join(", ")}`, "These are required for your role and aren't on file yet.", "/me");
    }
  }
  let clearedChanges = 0;
  for (const s of staffList) {
    const cleared = !blocked.has(s.id);
    if (cleared !== s.cleared) {
      await db.update(schema.staff).set({ cleared }).where(eq(schema.staff.id, s.id));
      clearedChanges++;
      await notifyRoles(
        ["ADMIN", "SCHEDULER", "OFFICE_MANAGER"],
        cleared ? `${s.firstName} ${s.lastName} is cleared to work again` : `${s.firstName} ${s.lastName} is not cleared to work`,
        cleared ? "All required documents are current." : "A required document has expired. Don't schedule them for that work until it's renewed.",
        `/staff/${s.id}`,
      );
    }
  }

  return { checked: docs.length, changed, reminders, escalations, clearedChanges, missingTasks };
}

/** For each active staff member with a hire date: required document types with nothing on file. */
export async function missingRequiredDocuments(todayIso: string, staffList?: (typeof schema.staff.$inferSelect)[]) {
  const people = staffList ?? (await db.select().from(schema.staff).where(eq(schema.staff.active, true)));
  const required = (await db.select().from(schema.documentTypes)).filter((t) => t.active && t.appliesTo === "STAFF" && t.requiredWithinDays !== null);
  if (!required.length) return [];
  const have = await db.select({ staffId: schema.documents.staffId, typeId: schema.documents.typeId }).from(schema.documents);
  const held = new Set(have.map((h) => `${h.staffId}:${h.typeId}`));
  const out: { staff: typeof schema.staff.$inferSelect; items: { code: string; name: string; rule: string | null; dueOn: string; overdue: boolean; dueSoon: boolean; blocksWork: boolean }[] }[] = [];
  for (const s of people) {
    if (!s.hireDate) continue;
    const items = required
      .filter((t) => !held.has(`${s.id}:${t.id}`))
      .map((t) => {
        const dueOn = addDays(s.hireDate!, t.requiredWithinDays!);
        return { code: t.code, name: t.name, rule: t.rule, dueOn, overdue: todayIso > dueOn, dueSoon: todayIso >= addDays(dueOn, -14), blocksWork: t.blocksWork };
      });
    if (items.length) out.push({ staff: s, items });
  }
  return out;
}

/** Documents shown on the dashboard, most urgent first. */
export async function attentionDocuments(limit = 50) {
  const rows = await db.query.documents.findMany({
    where: inArray(schema.documents.status, ["EXPIRED", "URGENT", "EXPIRING"]),
    with: { type: true, client: true, staff: true },
    orderBy: [desc(schema.documents.status)],
    limit: 500,
  });
  const t = today();
  return rows
    .map((d) => ({ ...d, daysLeft: daysLeft(d, d.type, t), effectiveExpiry: effectiveExpiry(d, d.type) }))
    .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
    .slice(0, limit);
}
