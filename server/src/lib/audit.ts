// Every view and change of client or staff information is written to the audit log (HIPAA).
import type { Request } from "express";
import { db, schema } from "../db/index.js";

export async function audit(
  req: Request | null,
  action: string,
  entity: string,
  entityId?: string | null,
  meta: Record<string, unknown> = {},
) {
  try {
    await db.insert(schema.auditLogs).values({
      userId: req?.user?.id ?? null,
      action,
      entity,
      entityId: entityId ?? null,
      meta,
      ip: req ? (req.ip ?? null) : null,
    });
  } catch (e) {
    console.error("audit log failed", e);
  }
}
