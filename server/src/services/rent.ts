// Rent and utilities: one period per home per month, bills attached, the split per client,
// payee emails drafted for approval, rent paid by the owner, reimbursements tracked and chased.
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { toCents, fromCents, splitByPct, fmtUSD } from "../lib/money.js";
import { formatMonth, monthStart, today } from "../lib/dates.js";
import { queueEmail } from "./email.js";
import { ensureTask } from "./notify.js";
import { env } from "../env.js";

/** On the 1st: a rent period for every active home, a task to collect bills, and bill request emails. */
export async function ensureMonth(monthIso = monthStart(today())) {
  const month = monthStart(monthIso);
  const homes = await db.select().from(schema.homes).where(eq(schema.homes.active, true));
  let created = 0;
  for (const h of homes) {
    const inserted = await db
      .insert(schema.rentPeriods)
      .values({ homeId: h.id, month, rentAmount: h.monthlyRent })
      .onConflictDoNothing()
      .returning();
    if (!inserted.length) continue;
    created++;
    await ensureTask({
      sourceKey: `rent:${h.id}:${month}:collect`,
      title: `${h.name}: bills and rent for ${formatMonth(month)}`,
      description: "Add the utility bills, check the split, approve the payee emails, then pay rent.",
      tag: "Homes",
      link: `/homes/${h.id}?month=${month}`,
      dueDate: `${month.slice(0, 8)}05`,
    });
    for (const u of h.utilityAccounts) {
      if (!u.billsByEmail && u.requestEmail) {
        await queueEmail({
          to: u.requestEmail,
          subject: `Bill copy request: account ${u.account ?? ""} (${h.address})`,
          body: `Hello,\n\nCould you please email us a copy of the most recent bill for account ${u.account ?? "[account]"} at ${h.address}?\n\nThank you,\n${env.AGENCY_NAME}`,
          purpose: "bill_request",
          needsApproval: false,
          relatedType: "rent_period",
          relatedId: inserted[0].id,
        });
      }
    }
  }
  return { month, created };
}

export async function loadPeriod(id: string) {
  return db.query.rentPeriods.findFirst({
    where: eq(schema.rentPeriods.id, id),
    with: {
      home: { with: { clients: true } },
      bills: true,
      shares: { with: { client: true, email: true } },
    },
  });
}

/**
 * Works out each client's share of rent and utilities and drafts the payee emails.
 * Shares already emailed are kept as they are, so a payee never gets two different amounts.
 */
export async function computeSplit(periodId: string) {
  const p = await loadPeriod(periodId);
  if (!p) throw new Error("Rent period not found");
  const clients = p.home.clients.filter((c) => c.active && Number(c.rentSharePct) > 0);
  const rentCents = toCents(p.rentAmount);
  const utilCents = p.bills.reduce((s, b) => s + toCents(b.amount), 0);
  const pcts = clients.map((c) => Number(c.rentSharePct));
  const rentParts = splitByPct(rentCents, pcts);
  const utilParts = splitByPct(utilCents, pcts);
  const totalPct = pcts.reduce((a, b) => a + b, 0) + Number(p.home.agencySharePct);
  const warnings: string[] = [];
  if (Math.abs(totalPct - 100) > 0.01) {
    warnings.push(`Client shares plus the agency share add up to ${totalPct.toFixed(2)}%, not 100%. Check the percentages on each client.`);
  }

  const locked = new Set(p.shares.filter((s) => s.email && s.email.status === "SENT").map((s) => s.clientId));
  const billLinks = p.bills.filter((b) => b.fileUrl).map((b) => ({ name: `${b.kind} bill`, url: b.fileUrl! }));

  for (const [i, c] of clients.entries()) {
    if (locked.has(c.id)) continue;
    const amount = rentParts[i] + utilParts[i];
    const existing = p.shares.find((s) => s.clientId === c.id);
    const lines = [
      `Rent share (${Number(c.rentSharePct)}%): ${fmtUSD(fromCents(rentParts[i]))}`,
      ...p.bills.map((b) => `${b.kind.charAt(0) + b.kind.slice(1).toLowerCase()}: ${fmtUSD(fromCents(Math.round((toCents(b.amount) * Number(c.rentSharePct)) / 100)))}`),
    ];
    const body =
      `Hello ${c.repPayeeName ?? ""},\n\n` +
      `Here is ${c.code}'s share of rent and utilities at ${p.home.address} for ${formatMonth(p.month)}.\n\n` +
      `${lines.join("\n")}\n\nTotal to reimburse: ${fmtUSD(fromCents(amount))}\n\n` +
      `Copies of the bills are linked below. Please send the payment to ${env.AGENCY_NAME}.\n\nThank you,\n${env.AGENCY_NAME}`;

    let emailId = existing?.emailId ?? null;
    if (c.repPayeeEmail) {
      if (emailId) {
        await db
          .update(schema.emailOutbox)
          .set({ body, attachments: billLinks, to: c.repPayeeEmail, status: "AWAITING_APPROVAL" })
          .where(eq(schema.emailOutbox.id, emailId));
      } else {
        const e = await queueEmail({
          to: c.repPayeeEmail,
          subject: `${c.code}: rent and utilities for ${formatMonth(p.month)}`,
          body,
          attachments: billLinks,
          purpose: "payee_reimbursement",
          needsApproval: true,
          relatedType: "rent_period",
          relatedId: p.id,
        });
        emailId = e.id;
      }
    } else {
      warnings.push(`${c.code} has no rep payee email, so no email was drafted.`);
    }

    const values = {
      rentPeriodId: p.id,
      clientId: c.id,
      sharePct: c.rentSharePct,
      rentPart: fromCents(rentParts[i]),
      utilitiesPart: fromCents(utilParts[i]),
      amount: fromCents(amount),
      emailId,
    };
    await db
      .insert(schema.rentShares)
      .values(values)
      .onConflictDoUpdate({ target: [schema.rentShares.rentPeriodId, schema.rentShares.clientId], set: values });
  }
  await db.update(schema.rentPeriods).set({ splitDoneAt: new Date() }).where(eq(schema.rentPeriods.id, p.id));
  return { period: await loadPeriod(p.id), warnings };
}

/** Daily: a polite follow-up when a payee hasn't reimbursed 14 days after the email, then weekly. */
export async function runReimbursementFollowUps(nowAt = new Date()) {
  const cutoff = new Date(nowAt.getTime() - 14 * 86400_000);
  const weekAgo = new Date(nowAt.getTime() - 7 * 86400_000);
  const rows = await db.query.rentShares.findMany({
    where: and(isNull(schema.rentShares.reimbursedAt)),
    with: { email: true, client: true, rentPeriod: { with: { home: true } } },
  });
  let sent = 0;
  for (const s of rows) {
    if (!s.email || s.email.status !== "SENT" || !s.email.sentAt || s.email.sentAt > cutoff) continue;
    if (s.lastFollowUpAt && s.lastFollowUpAt > weekAgo) continue;
    if (!s.client.repPayeeEmail) continue;
    await queueEmail({
      to: s.client.repPayeeEmail,
      subject: `Reminder: ${s.client.code} rent and utilities for ${formatMonth(s.rentPeriod.month)}`,
      body: `Hello ${s.client.repPayeeName ?? ""},\n\nThis is a friendly reminder that ${fmtUSD(s.amount)} for ${s.client.code}'s share of rent and utilities at ${s.rentPeriod.home.address} for ${formatMonth(s.rentPeriod.month)} hasn't been received yet.\n\nIf you've already sent it, thank you, and please ignore this email.\n\n${env.AGENCY_NAME}`,
      purpose: "payee_follow_up",
      needsApproval: false,
      relatedType: "rent_share",
      relatedId: s.id,
    });
    await db.update(schema.rentShares).set({ lastFollowUpAt: nowAt }).where(eq(schema.rentShares.id, s.id));
    sent++;
  }
  return { followUps: sent };
}

