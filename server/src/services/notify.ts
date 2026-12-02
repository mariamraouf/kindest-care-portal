import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { Role } from "../db/schema.js";
import { sendPush } from "./push.js";
import { queueEmail } from "./email.js";
import { env } from "../env.js";

/**
 * Every notification goes three ways: the bell in the portal, a pop-up on any device the person turned
 * pop-ups on for, and (for office staff who want it) an email with a link back to the portal.
 */
export async function notifyUsers(userIds: string[], title: string, body?: string, link?: string) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  await db.insert(schema.notifications).values(ids.map((userId) => ({ userId, title, body, link })));
  try {
    await sendPush(ids, { title, body, link });
  } catch (e) {
    console.error("Pop-up notifications failed", (e as Error).message);
  }
  // Direct care staff already get their own reminder emails, so copies go to office users only.
  const people = await db
    .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name, role: schema.users.role, on: schema.users.emailNotifications })
    .from(schema.users)
    .where(and(inArray(schema.users.id, ids), eq(schema.users.active, true)));
  for (const p of people) {
    if (!p.on || p.role === "STAFF") continue;
    const url = `${env.APP_URL.replace(/\/$/, "")}${link ?? "/"}`;
    await queueEmail({
      to: p.email,
      subject: `${env.AGENCY_NAME}: ${title}`,
      body: `Hi ${p.name.split(" ")[0]},\n\n${title}${body ? `\n${body}` : ""}\n\nOpen it in the portal: ${url}\n\nYou can turn these emails off in the portal under Password and notifications.`,
      purpose: "notification_copy",
      needsApproval: false,
    });
  }
}

export async function notifyRoles(roles: Role[], title: string, body?: string, link?: string) {
  const us = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(inArray(schema.users.role, roles), eq(schema.users.active, true)));
  await notifyUsers(us.map((u) => u.id), title, body, link);
}

/** The user account linked to a staff record, if they have one. */
export async function userForStaff(staffId: string) {
  return db.query.users.findFirst({ where: eq(schema.users.staffId, staffId) });
}

/**
 * Creates a task once. `sourceKey` makes repeat runs of the daily job safe:
 * the same reminder never turns into two tasks.
 */
export async function ensureTask(t: typeof schema.tasks.$inferInsert & { sourceKey: string }) {
  const rows = await db.insert(schema.tasks).values(t).onConflictDoNothing({ target: schema.tasks.sourceKey }).returning();
  return rows[0] ?? null;
}
