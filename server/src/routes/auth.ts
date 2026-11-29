import { Router } from "express";
import { z } from "zod";
import QRCode from "qrcode";
import { eq, and, isNull, count } from "drizzle-orm";
import rateLimit from "express-rate-limit";
import { db, schema } from "../db/index.js";
import { h, parse, HttpError, badRequest } from "../lib/http.js";
import {
  checkPassword, hashPassword, validatePassword, setSessionCookie, clearSessionCookie, signMfaTicket, readToken,
  verifyTotp, newTotpSecret, totpUri, requireAuth,
} from "../auth/session.js";
import { ROLE_CAPS, ROLE_LABELS } from "../auth/permissions.js";
import { audit } from "../lib/audit.js";
import { env } from "../env.js";

export const auth = Router();

const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });

auth.post("/login", limiter, h(async (req, res) => {
  const { email, password } = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
  const u = await db.query.users.findFirst({ where: eq(schema.users.email, email.toLowerCase()) });
  const fail = () => new HttpError(401, "That email and password don't match");
  if (!u || !u.active) throw fail();
  if (u.lockedUntil && u.lockedUntil > new Date()) {
    throw new HttpError(429, "Too many attempts. Try again in 15 minutes, or ask the administrator to reset your password.");
  }
  if (!(await checkPassword(password, u.passwordHash))) {
    const failed = u.failedLogins + 1;
    await db
      .update(schema.users)
      .set({ failedLogins: failed, lockedUntil: failed >= 5 ? new Date(Date.now() + 15 * 60_000) : null })
      .where(eq(schema.users.id, u.id));
    await audit(req, "login_failed", "user", u.id);
    throw fail();
  }
  await db.update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, u.id));
  if (u.mfaEnabled) return { mfaRequired: true, ticket: signMfaTicket(u.id) };
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, u.id));
  setSessionCookie(res, u.id);
  await audit({ ...req, user: { id: u.id } } as never, "login", "user", u.id);
  return { ok: true, mfaSetupRequired: env.REQUIRE_MFA && !u.mfaEnabled };
}));

auth.post("/mfa", limiter, h(async (req, res) => {
  const { ticket, code } = parse(z.object({ ticket: z.string(), code: z.string().min(6) }), req.body);
  let id: string;
  try {
    id = readToken(ticket, "mfa");
  } catch {
    throw new HttpError(401, "That sign-in took too long. Please start again.");
  }
  const u = await db.query.users.findFirst({ where: eq(schema.users.id, id) });
  if (!u || !u.mfaSecret || !verifyTotp(u.mfaSecret, code)) throw new HttpError(401, "That code isn't right. Check your authenticator app and try again.");
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, u.id));
  setSessionCookie(res, u.id);
  await audit({ ...req, user: { id: u.id } } as never, "login", "user", u.id, { mfa: true });
  return { ok: true };
}));

/** Public: lets the sign-in page show the demo banner and test logins. */
auth.get("/demo", h(async () => ({
  demo: env.DEMO_MODE,
  logins: env.DEMO_MODE
    ? [
        { role: "Owner (administrator)", email: "owner@example.com" },
        { role: "Office Manager", email: "office@example.com" },
        { role: "Compliance / QA", email: "qa@example.com" },
        { role: "Billing", email: "billing@example.com" },
        { role: "Direct care staff", email: "tanya.brooks@example.com" },
        { role: "iConnect data entry", email: "entry@example.com" },
      ]
    : [],
  password: env.DEMO_MODE ? "KindestCare2026" : null,
})));

auth.post("/logout", h(async (req, res) => {
  if (req.user) await audit(req, "logout", "user", req.user.id);
  clearSessionCookie(res);
  return { ok: true };
}));

auth.get("/me", requireAuth, h(async (req) => {
  const u = req.user!;
  const [{ unread }] = await db
    .select({ unread: count() })
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, u.id), isNull(schema.notifications.readAt)));
  return {
    user: { ...u, roleLabel: ROLE_LABELS[u.role] },
    capabilities: ROLE_CAPS[u.role],
    unread,
    agency: env.AGENCY_NAME,
    timezone: env.AGENCY_TIMEZONE,
    demo: env.DEMO_MODE,
    requireMfa: env.REQUIRE_MFA,
  };
}));

auth.post("/mfa/setup", requireAuth, h(async (req) => {
  const secret = newTotpSecret();
  await db.update(schema.users).set({ mfaSecret: secret, mfaEnabled: false }).where(eq(schema.users.id, req.user!.id));
  const uri = totpUri(req.user!.email, secret);
  return { secret, qr: await QRCode.toDataURL(uri) };
}));

auth.post("/mfa/enable", requireAuth, h(async (req) => {
  const { code } = parse(z.object({ code: z.string().min(6) }), req.body);
  const u = await db.query.users.findFirst({ where: eq(schema.users.id, req.user!.id) });
  if (!u?.mfaSecret || !verifyTotp(u.mfaSecret, code)) throw badRequest("That code isn't right. Try the newest code in your app.");
  await db.update(schema.users).set({ mfaEnabled: true }).where(eq(schema.users.id, u.id));
  await audit(req, "mfa_enabled", "user", u.id);
  return { ok: true };
}));

auth.post("/password", requireAuth, h(async (req) => {
  const { current, next } = parse(z.object({ current: z.string(), next: z.string() }), req.body);
  const u = await db.query.users.findFirst({ where: eq(schema.users.id, req.user!.id) });
  if (!u || !(await checkPassword(current, u.passwordHash))) throw badRequest("Your current password isn't right");
  const problem = validatePassword(next);
  if (problem) throw badRequest(problem);
  await db.update(schema.users).set({ passwordHash: await hashPassword(next) }).where(eq(schema.users.id, u.id));
  await audit(req, "password_changed", "user", u.id);
  return { ok: true };
}));
