import { Router } from "express";
import { z } from "zod";
import { eq, asc } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { db, schema } from "../db/index.js";
import { h, parse, notFound, badRequest } from "../lib/http.js";
import { requireCap, hashPassword } from "../auth/session.js";
import { ROLE_LABELS } from "../auth/permissions.js";
import { roleEnum } from "../db/schema.js";
import { audit } from "../lib/audit.js";

export const users = Router();
users.use(requireCap("users.manage"));

const tempPassword = () => randomBytes(9).toString("base64url") + "7a";
const publicUser = (u: typeof schema.users.$inferSelect) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, roleLabel: ROLE_LABELS[u.role], active: u.active,
  staffId: u.staffId, mfaEnabled: u.mfaEnabled, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
});

users.get("/", h(async () => {
  const rows = await db.select().from(schema.users).orderBy(asc(schema.users.name));
  return rows.map(publicUser);
}));

users.post("/", h(async (req) => {
  const b = parse(z.object({
    email: z.string().email(),
    name: z.string().min(1),
    role: z.enum(roleEnum.enumValues),
    staffId: z.string().nullable().optional(),
  }), req.body);
  const exists = await db.query.users.findFirst({ where: eq(schema.users.email, b.email.toLowerCase()) });
  if (exists) throw badRequest("There's already an account with that email");
  const pw = tempPassword();
  const [u] = await db.insert(schema.users).values({
    email: b.email.toLowerCase(), name: b.name, role: b.role, staffId: b.staffId ?? null, passwordHash: await hashPassword(pw),
  }).returning();
  await audit(req, "create", "user", u.id, { role: b.role });
  return { user: publicUser(u), temporaryPassword: pw };
}));

users.patch("/:id", h(async (req) => {
  const b = parse(z.object({
    name: z.string().min(1).optional(),
    role: z.enum(roleEnum.enumValues).optional(),
    active: z.boolean().optional(),
    staffId: z.string().nullable().optional(),
  }), req.body);
  if (req.params.id === req.user!.id && (b.active === false || (b.role && b.role !== "ADMIN"))) {
    throw badRequest("You can't remove your own administrator access");
  }
  const [u] = await db.update(schema.users).set(b).where(eq(schema.users.id, String(req.params.id))).returning();
  if (!u) throw notFound("User");
  await audit(req, "update", "user", u.id, b);
  return publicUser(u);
}));

users.post("/:id/reset-password", h(async (req) => {
  const pw = tempPassword();
  const [u] = await db.update(schema.users)
    .set({ passwordHash: await hashPassword(pw), failedLogins: 0, lockedUntil: null })
    .where(eq(schema.users.id, String(req.params.id))).returning();
  if (!u) throw notFound("User");
  await audit(req, "reset_password", "user", u.id);
  return { temporaryPassword: pw };
}));

users.post("/:id/reset-mfa", h(async (req) => {
  const [u] = await db.update(schema.users).set({ mfaEnabled: false, mfaSecret: null }).where(eq(schema.users.id, String(req.params.id))).returning();
  if (!u) throw notFound("User");
  await audit(req, "reset_mfa", "user", u.id);
  return { ok: true };
}));
