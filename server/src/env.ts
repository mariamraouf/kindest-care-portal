import "dotenv/config";
import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: bool,
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  APP_URL: z.string().default("http://localhost:5173"),
  AGENCY_NAME: z.string().default("Kindest Care Services"),
  AGENCY_TIMEZONE: z.string().default("America/New_York"),
  SESSION_HOURS: z.coerce.number().default(10),
  REQUIRE_MFA: bool, // when true, every user must set up two-step login
  SERVE_WEB: bool, // when true, the server also serves the built web app
  DEMO_MODE: bool, // when true, shows a demo banner and the example logins. Example data only, never real clients.

  // Email (outgoing). Leave SMTP_HOST empty to log emails instead of sending them.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  // Require an encrypted connection to the mailbox (always true in real use; only turned off for local tests).
  SMTP_REQUIRE_TLS: z.string().optional().transform((v) => v !== "false"),
  MAIL_FROM: z.string().default("Kindest Care Portal <portal@example.com>"),

  // Shared secret for the inbound email webhook (incidents and bills mailboxes).
  INBOUND_EMAIL_SECRET: z.string().optional(),

  // AI. "mock" works offline with rule-based logic. "http" calls any chat-completions style endpoint
  // that is covered by a signed BAA. Never point this at a service without one.
  AI_PROVIDER: z.enum(["mock", "http"]).default("mock"),
  AI_BASE_URL: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().optional(),

  // Microsoft 365 / OneDrive (app registration with Files.ReadWrite.All). Optional.
  MS_TENANT_ID: z.string().optional(),
  MS_CLIENT_ID: z.string().optional(),
  MS_CLIENT_SECRET: z.string().optional(),
  MS_DRIVE_USER: z.string().optional(), // the OneDrive owner, e.g. admin@kindestcare.com

  RUN_JOBS: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
});

export const env = Env.parse(process.env);
export const isProd = env.NODE_ENV === "production";
