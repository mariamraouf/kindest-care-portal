import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { Candidates } from "./ai.js";

/** The lists the AI is allowed to pick from when it matches a document or email to a person. */
export async function loadCandidates(): Promise<Candidates> {
  const [cs, ss, ts] = await Promise.all([
    db.select().from(schema.clients).where(eq(schema.clients.active, true)),
    db.select().from(schema.staff).where(eq(schema.staff.active, true)),
    db.select().from(schema.documentTypes).where(eq(schema.documentTypes.active, true)),
  ]);
  return {
    clients: cs.map((c) => ({ id: c.id, code: c.code, name: `${c.firstName} ${c.lastName}` })),
    staff: ss.map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}`, email: s.email })),
    types: ts.map((t) => ({ code: t.code, name: t.name, appliesTo: t.appliesTo })),
  };
}
