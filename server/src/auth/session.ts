// Sign-in sessions live in an httpOnly cookie holding a signed token. Passwords are hashed with bcrypt.
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { authenticator } from "otplib";
import type { Request, Response, NextFunction } from "express";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { env, isProd } from "../env.js";
import { HttpError, forbidden } from "../lib/http.js";
import { can, type Capability } from "./permissions.js";
import type { Role } from "../db/schema.js";

export const COOKIE = "kcs_session";

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  staffId: string | null;
  mfaEnabled: boolean;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}

authenticator.options = { window: 1 };

export const hashPassword = (pw: string) => bcrypt.hash(pw, 12);
export const checkPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

export function validatePassword(pw: string): string | null {
  if (pw.length < 12) return "Use at least 12 characters";
  if (!/[a-z]/i.test(pw) || !/\d/.test(pw)) return "Use letters and at least one number";
  return null;
}

export function signSession(userId: string) {
  return jwt.sign({ sub: userId, typ: "session" }, env.JWT_SECRET, { expiresIn: `${env.SESSION_HOURS}h` });
}
export function signMfaTicket(userId: string) {
  return jwt.sign({ sub: userId, typ: "mfa" }, env.JWT_SECRET, { expiresIn: "5m" });
}
export function readToken(token: string, typ: "session" | "mfa"): string {
  const payload = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload;
  if (payload.typ !== typ || typeof payload.sub !== "string") throw new Error("bad token");
  return payload.sub;
}

export function setSessionCookie(res: Response, userId: string) {
  res.cookie(COOKIE, signSession(userId), {
    httpOnly: true,
    secure: isProd,
    sameSite: "strict",
    maxAge: env.SESSION_HOURS * 3600_000,
    path: "/",
  });
}
export function clearSessionCookie(res: Response) {
  res.clearCookie(COOKIE, { path: "/" });
}

export const verifyTotp = (secret: string, code: string) => authenticator.verify({ token: code.replace(/\s/g, ""), secret });
export const newTotpSecret = () => authenticator.generateSecret();
export const totpUri = (email: string, secret: string) => authenticator.keyuri(email, env.AGENCY_NAME + " Portal", secret);

/** Loads the signed-in user on every request (if any). */
export async function loadUser(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (!token) return next();
  try {
    const id = readToken(token, "session");
    const u = await db.query.users.findFirst({ where: eq(schema.users.id, id) });
    if (u && u.active) {
      req.user = { id: u.id, email: u.email, name: u.name, role: u.role, staffId: u.staffId, mfaEnabled: u.mfaEnabled };
    }
  } catch {
    /* expired or invalid token: treated as signed out */
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, "Please sign in"));
  if (env.REQUIRE_MFA && !req.user.mfaEnabled && !req.path.startsWith("/auth")) {
    return next(new HttpError(403, "Set up two-step login to continue", { mfaSetupRequired: true }));
  }
  next();
}

export const requireCap = (...caps: Capability[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, "Please sign in"));
  if (!caps.some((c) => can(req.user!.role, c))) return next(forbidden());
  next();
};

export const userCan = (req: Request, cap: Capability) => !!req.user && can(req.user.role, cap);
