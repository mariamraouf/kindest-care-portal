// The expiry ladder: Valid -> Expiring -> Urgent -> Expired, and Renewed once a newer copy is in.
import type { DocStatus } from "../db/schema.js";
import { addMonths, daysBetween } from "./dates.js";

export type DocRules = { reminderDays: number; urgentDays: number; validityMonths: number | null };

/** Expiry date to use: the one on the document, or issue date + the type's usual validity. */
export function effectiveExpiry(
  doc: { expiryDate: string | null; issueDate: string | null },
  rules: DocRules,
): string | null {
  if (doc.expiryDate) return doc.expiryDate;
  if (doc.issueDate && rules.validityMonths) return addMonths(doc.issueDate, rules.validityMonths);
  return null;
}

export function statusFor(
  doc: { expiryDate: string | null; issueDate: string | null; renewedById?: string | null },
  rules: DocRules,
  todayIso: string,
): DocStatus {
  if (doc.renewedById) return "RENEWED";
  const exp = effectiveExpiry(doc, rules);
  if (!exp) return "NO_EXPIRY";
  const left = daysBetween(todayIso, exp);
  if (left < 0) return "EXPIRED";
  if (left <= rules.urgentDays) return "URGENT";
  if (left <= rules.reminderDays) return "EXPIRING";
  return "VALID";
}

export function daysLeft(doc: { expiryDate: string | null; issueDate: string | null }, rules: DocRules, todayIso: string) {
  const exp = effectiveExpiry(doc, rules);
  return exp ? daysBetween(todayIso, exp) : null;
}

/**
 * Should the staff member get a reminder today? First at the reminder threshold, then weekly
 * while it stays open. Expired documents get one last notice and then show on the dashboard.
 */
export function reminderDue(
  status: DocStatus,
  lastReminderAt: Date | null,
  nowAt: Date = new Date(),
): boolean {
  if (status === "VALID" || status === "RENEWED" || status === "NO_EXPIRY") return false;
  if (!lastReminderAt) return true;
  const days = (nowAt.getTime() - lastReminderAt.getTime()) / 86_400_000;
  return days >= 7;
}
