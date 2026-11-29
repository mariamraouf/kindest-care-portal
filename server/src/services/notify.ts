import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { Role } from "../db/schema.js";

export async function notifyUsers(userIds: string[], title: string, body?: string, link?: string) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  await db.insert(schema.notifications).values(ids.map((userId) => ({ userId, title, body, link })));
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
