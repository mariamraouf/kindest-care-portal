import type { Request, Response, NextFunction, RequestHandler } from "express";
import { z, ZodError, type ZodType } from "zod";

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}
export const notFound = (what = "Record") => new HttpError(404, `${what} not found`);
export const forbidden = (msg = "You don't have access to this") => new HttpError(403, msg);
export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details);

export function parse<T extends ZodType>(schema: T, data: unknown): z.infer<T> {
  return schema.parse(data);
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: "Some fields need fixing",
      fields: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  console.error(err);
  return res.status(500).json({ error: "Something went wrong on our side. Try again, and tell Mariam if it keeps happening." });
}

/** Wrap an async handler (Express 5 handles promise rejections, this just types it). */
export const h = (fn: (req: Request, res: Response) => Promise<unknown> | unknown): RequestHandler =>
  async (req, res, next) => {
    try {
      const out = await fn(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) {
      next(e);
    }
  };

// Common zod helpers
export const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-30");
export const zOptDay = zDay.nullable().optional().or(z.literal("").transform(() => null));
export const zOptText = z.string().trim().nullable().optional().transform((v) => (v ? v : null));
export const zMoney = z.union([z.number(), z.string()]).transform((v) => Number(v).toFixed(2));
export const zPct = z.union([z.number(), z.string()]).transform((v) => {
  const n = Number(v);
  if (Number.isNaN(n) || n < 0 || n > 100) throw new Error("Percent must be between 0 and 100");
  return n.toFixed(2);
});
