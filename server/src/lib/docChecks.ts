// The accuracy check that runs on every document before it's saved, and again whenever a field is changed.
// Each check is plain: what was checked, and whether it passed, needs a look, or is wrong.

import dayjs from "dayjs";
import { addMonths } from "./dates.js";
import { nameOnDocument, lastNameOnDocument, findDates } from "./docParse.js";

export type CheckStatus = "ok" | "warn" | "fail";
export type Check = { key: string; label: string; status: CheckStatus; detail: string };
export type CheckResult = { checks: Check[]; status: "passed" | "needs_review"; failed: number; warnings: number };

export type CheckInput = {
  type: { code: string; name: string; validityMonths: number | null; appliesTo: "CLIENT" | "STAFF" } | null;
  person: { kind: "CLIENT" | "STAFF"; name: string; code?: string | null } | null;
  issueDate: string | null;
  expiryDate: string | null;
  today: string;
  text?: string | null; // what was read from the file, if a file was uploaded
  readMethod?: "text" | "ocr" | "none" | null;
  ocrConfidence?: number | null;
  duplicateOf?: { expiryDate: string | null } | null;
};

// Documents that legitimately have no expiry date of their own.
const NO_EXPIRY_TYPES = new Set(["DCCC", "MCARD", "QS"]);
// Documents that always carry the holder's name, so a missing name is a real problem.
const NAME_REQUIRED_TYPES = new Set(["DL", "AUTO", "CPR", "MAV", "L2"]);

const fmt = (d: string) => dayjs(d).format("MMM D, YYYY");

export function checkDocument(i: CheckInput): CheckResult {
  const checks: Check[] = [];
  const add = (key: string, label: string, status: CheckStatus, detail: string) => checks.push({ key, label, status, detail });

  // 1. Could the file be read?
  if (i.readMethod !== undefined && i.readMethod !== null) {
    if (i.readMethod === "none") add("readable", "File readable", "warn", "No text could be read from this file. Check every field against the document by eye.");
    else if (i.readMethod === "ocr" && (i.ocrConfidence ?? 1) < 0.6) add("readable", "File readable", "warn", "The photo is hard to read (blurry, dark or at an angle). Check the dates carefully, or retake the photo.");
    else add("readable", "File readable", "ok", i.readMethod === "ocr" ? "Read from the image." : "Read from the document's text.");
  }

  // 2. What kind of document is it?
  if (!i.type) add("type", "Document type", "fail", "Choose what kind of document this is.");
  else if (i.person && i.type.appliesTo !== i.person.kind) add("type", "Document type", "fail", `A ${i.type.name.toLowerCase()} belongs to a ${i.type.appliesTo === "STAFF" ? "staff member" : "client"}, not a ${i.person.kind === "STAFF" ? "staff member" : "client"}.`);
  else add("type", "Document type", "ok", i.type.name);

  // 3. Whose is it, and does their name appear on it?
  if (!i.person) add("person", "Belongs to", "fail", "Choose who this document belongs to.");
  else if (i.text && i.text.trim()) {
    const full = nameOnDocument(i.person.name, i.text);
    const code = i.person.code ? new RegExp(`\\b${i.person.code}\\b`, "i").test(i.text) : false;
    if (full || code) add("person", "Name matches", "ok", `${i.person.name}'s name is on the document.`);
    else if (lastNameOnDocument(i.person.name, i.text)) add("person", "Name matches", "warn", `Only the last name matched. Check this is ${i.person.name}'s document.`);
    else add("person", "Name matches", i.type && NAME_REQUIRED_TYPES.has(i.type.code) ? "fail" : "warn", `${i.person.name}'s name isn't on the document. Check it belongs to them.`);
  } else add("person", "Belongs to", "ok", i.person.name);

  // 4. Dates make sense.
  const exp = i.expiryDate ?? (i.issueDate && i.type?.validityMonths ? addMonths(i.issueDate, i.type.validityMonths) : null);
  if (!i.expiryDate && !i.issueDate) {
    if (i.type && NO_EXPIRY_TYPES.has(i.type.code)) add("dates", "Dates", "ok", "This document doesn't expire.");
    else add("dates", "Dates", "fail", "No dates found. Add the expiry date (or the issue date for documents renewed every year).");
  } else if (!i.expiryDate && i.issueDate && i.type?.validityMonths) {
    add("dates", "Expiry date", "ok", `Worked out as ${fmt(exp!)} (${i.type.validityMonths} months from the issue date).`);
  } else if (!i.expiryDate && !(i.type && NO_EXPIRY_TYPES.has(i.type.code))) {
    add("dates", "Expiry date", "fail", "There's no expiry date. Add it from the document.");
  } else {
    add("dates", "Expiry date entered", "ok", exp ? fmt(exp) : "None");
  }

  // 4b. Are the dates typed in actually the ones written on the document?
  if (i.text && i.text.trim() && (i.issueDate || i.expiryDate)) {
    const found = findDates(i.text);
    const onDoc = new Set(found.map((d) => d.iso));
    const shown = (label: "expiry" | "issue") => {
      const labelled = found.filter((d) => d.label === label).map((d) => fmt(d.iso));
      // Leave out a date of birth (anything 14+ years ago) when listing what the document shows.
      const cutoff = dayjs(i.today).subtract(14, "year").format("YYYY-MM-DD");
      const list = labelled.length ? labelled : [...onDoc].filter((d) => d > cutoff && !found.find((f) => f.iso === d && f.label === "dob")).sort().map(fmt);
      return list.length ? ` The document shows ${[...new Set(list)].join(", ")}.` : "";
    };
    if (!found.length) {
      add("dates_match", "Dates match the document", "warn", "No dates could be read on the document to compare with. Check them by eye.");
    } else {
      for (const [field, value, label] of [["expiry_match", i.expiryDate, "expiry"], ["issue_match", i.issueDate, "issue"]] as const) {
        if (!value) continue;
        const name = label === "expiry" ? "Expiry date" : "Issue date";
        if (onDoc.has(value)) add(field, `${name} matches the document`, "ok", `${fmt(value)} is written on it.`);
        else add(field, `${name} matches the document`, "fail", `${fmt(value)} isn't on the document.${shown(label)}`);
      }
    }
  }

  if (i.issueDate && i.issueDate > i.today) add("issue_future", "Issue date", "fail", `The issue date (${fmt(i.issueDate)}) is in the future. It's probably misread.`);
  if (i.issueDate && i.expiryDate && i.expiryDate <= i.issueDate) add("order", "Date order", "fail", "The expiry date is on or before the issue date. One of them is wrong.");
  if (exp && exp < i.today) add("expired", "Still valid", "fail", `This copy expired on ${fmt(exp)}. Get the renewed one.`);
  else if (exp) add("expired", "Still valid", "ok", `Valid for ${dayjs(exp).diff(dayjs(i.today), "day")} more days.`);
  if (exp && dayjs(exp).diff(dayjs(i.today), "year", true) > 10) add("far", "Expiry date", "warn", `Expires in more than 10 years (${fmt(exp)}). Check the year.`);
  if (i.issueDate && i.expiryDate && i.type?.validityMonths) {
    const months = dayjs(i.expiryDate).diff(dayjs(i.issueDate), "month", true);
    if (Math.abs(months - i.type.validityMonths) > 2) {
      add("length", "Usual length", "warn", `A ${i.type.name.toLowerCase()} usually lasts ${i.type.validityMonths} months, but these dates are ${Math.round(months)} months apart. Check both dates.`);
    }
  }

  // CPR and First Aid must be classroom with a certified trainer (SOP-ADM-009).
  if (i.type?.code === "CPR" && i.text && /\bonline\b|\be-?learning\b|\bweb-?based\b/i.test(i.text) && !/skills (session|check|test)|in[- ]person|classroom|hands[- ]on/i.test(i.text)) {
    add("cpr_online", "Classroom CPR", "fail", "This card looks online-only. APD needs a classroom course with a certified trainer.");
  }

  // 5. Already on file?
  if (i.duplicateOf) add("duplicate", "Already on file", "warn", `The same document${i.duplicateOf.expiryDate ? ` (expiring ${fmt(i.duplicateOf.expiryDate)})` : ""} is already on file for this person.`);

  const failed = checks.filter((c) => c.status === "fail").length;
  const warnings = checks.filter((c) => c.status === "warn").length;
  return { checks, failed, warnings, status: failed || warnings ? "needs_review" : "passed" };
}
