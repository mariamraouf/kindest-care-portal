// Outgoing email goes through an outbox. Anything that needs the owner's OK waits as
// "awaiting approval"; everything else is sent by the minute job.
import nodemailer, { type Transporter } from "nodemailer";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { env } from "../env.js";

type NewEmail = {
  to: string;
  cc?: string | null;
  subject: string;
  body: string;
  attachments?: { name: string; url: string }[];
  purpose: string;
  needsApproval: boolean;
  relatedType?: string;
  relatedId?: string;
};

export async function queueEmail(e: NewEmail) {
  const [row] = await db
    .insert(schema.emailOutbox)
    .values({
      ...e,
      attachments: e.attachments ?? [],
      status: e.needsApproval ? "AWAITING_APPROVAL" : "APPROVED",
    })
    .returning();
  return row;
}

let transport: Transporter | null = null;
function getTransport() {
  if (!env.SMTP_HOST) return null;
  transport ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    requireTLS: env.SMTP_PORT !== 465 && env.SMTP_REQUIRE_TLS,
    ignoreTLS: !env.SMTP_REQUIRE_TLS,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  return transport;
}

/** Sends every approved email. Attachments are sent as secure links, never as raw files. */
export async function sendApprovedEmails() {
  const ready = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.status, "APPROVED")).limit(25);
  let sent = 0;
  for (const m of ready) {
    const links = m.attachments.length
      ? "\n\nAttachments:\n" + m.attachments.map((a) => `- ${a.name}: ${a.url}`).join("\n")
      : "";
    try {
      const t = getTransport();
      if (t) {
        await t.sendMail({ from: env.MAIL_FROM, to: m.to, cc: m.cc ?? undefined, subject: m.subject, text: m.body + links });
      } else if (env.NODE_ENV !== "test") {
        console.log(`[email not sent: SMTP not set up] to=${m.to} subject="${m.subject}"`);
      }
      await db.update(schema.emailOutbox).set({ status: "SENT", sentAt: new Date(), error: null }).where(eq(schema.emailOutbox.id, m.id));
      sent++;
    } catch (err) {
      await db
        .update(schema.emailOutbox)
        .set({ status: "FAILED", error: String((err as Error).message ?? err) })
        .where(eq(schema.emailOutbox.id, m.id));
    }
  }
  return { sent };
}

export async function approveEmails(ids: string[], userId: string) {
  if (!ids.length) return 0;
  const rows = await db
    .update(schema.emailOutbox)
    .set({ status: "APPROVED", approvedById: userId, approvedAt: new Date() })
    .where(and(inArray(schema.emailOutbox.id, ids), eq(schema.emailOutbox.status, "AWAITING_APPROVAL")))
    .returning({ id: schema.emailOutbox.id });
  return rows.length;
}

/** Sends one email immediately (not through the outbox) to check the mailbox settings work. */
export async function sendTestEmail(to: string) {
  const t = getTransport();
  if (!t) throw new Error("No mailbox is connected");
  await t.verify();
  await t.sendMail({
    from: env.MAIL_FROM,
    to,
    subject: `${env.AGENCY_NAME} portal: test email`,
    text: "This is a test from the portal. If you can read this, reminders and notifications will reach people by email.",
  });
}
