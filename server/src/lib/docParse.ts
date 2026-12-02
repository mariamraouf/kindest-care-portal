// Reading dates and names out of document text, written to survive OCR mistakes.
// Licences and cards often come out of OCR with garbled labels ("EXP" read as "wee"), so labels are
// used when they're readable and the dates' order and spacing decide when they're not.

import dayjs from "dayjs";

export type FoundDate = { iso: string; index: number; context: string; label: "expiry" | "issue" | "dob" | null };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function valid(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return dayjs(s).format("YYYY-MM-DD") === s ? s : null;
}

const LABELS: [RegExp, FoundDate["label"]][] = [
  [/\b(exp\w*|valid\s*(until|thru|through|to)|renew\w*|good\s*(until|thru)|due\s*date|end\s*date|4b)\b/i, "expiry"],
  [/\b(dob|birth\w*|born|3\s*dob)\b/i, "dob"],
  [/\b(iss\w*|effective|eff\b|date\s*of\s*(exam|issue|service|completion|training)|completed|complete\s*date|signed|start\s*date|4a)\b/i, "issue"],
];

/** Every date in the text, in US formats (MM/DD/YYYY, MM-DD-YY), ISO, and "Jan 15, 2031" or "15 JAN 2031". */
export function findDates(text: string): FoundDate[] {
  const out: FoundDate[] = [];
  const push = (iso: string | null, index: number) => {
    if (!iso) return;
    const before = text.slice(Math.max(0, index - 28), index);
    // Only the words on the same line (or the line right above) count as this date's label.
    const lineCtx = before.split(/\n/).slice(-2).join(" ");
    const label = LABELS.find(([re]) => re.test(lineCtx.split(/\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}/).pop() ?? lineCtx))?.[1] ?? null;
    out.push({ iso, index, context: lineCtx.trim(), label });
  };
  for (const m of text.matchAll(/\b(\d{1,2})\s?[/\-.]\s?(\d{1,2})\s?[/\-.]\s?(\d{4}|\d{2})\b/g)) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    push(valid(y, Number(m[1]), Number(m[2])), m.index!);
  }
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) push(valid(Number(m[1]), Number(m[2]), Number(m[3])), m.index!);
  for (const m of text.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/gi)) {
    push(valid(Number(m[3]), MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, Number(m[2])), m.index!);
  }
  for (const m of text.matchAll(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/gi)) {
    push(valid(Number(m[3]), MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, Number(m[1])), m.index!);
  }
  return out.sort((a, b) => a.index - b.index);
}

/**
 * Picks the issue and expiry dates.
 * 1) Readable labels win. 2) A date range ("06/01/2026 - 12/01/2026", "to", "through") is issue then expiry.
 * 3) Otherwise: anything 14+ years before today is a date of birth; of what's left, the latest is the
 *    expiry and the one before it is the issue date.
 */
export function pickDates(text: string, todayIso: string): { issueDate: string | null; expiryDate: string | null; dob: string | null; how: string[] } {
  const how: string[] = [];
  const dates = findDates(text);
  let expiry = dates.find((d) => d.label === "expiry")?.iso ?? null;
  let issue = dates.find((d) => d.label === "issue")?.iso ?? null;
  let dob = dates.find((d) => d.label === "dob")?.iso ?? null;
  if (expiry) how.push(`Expiry date ${expiry} is labelled on the document`);
  if (issue) how.push(`Issue date ${issue} is labelled on the document`);

  if (!expiry || !issue) {
    const range = text.match(/(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\s*(?:-|to|thru|through|until)\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})/i);
    if (range) {
      const a = findDates(range[1])[0]?.iso;
      const b = findDates(range[2])[0]?.iso;
      if (a && b && a < b) {
        issue ??= a;
        expiry ??= b;
        how.push(`Took the date range ${a} to ${b}`);
      }
    }
  }

  if (!expiry || !issue) {
    const birthCutoff = dayjs(todayIso).subtract(14, "year").format("YYYY-MM-DD");
    const unique = [...new Set(dates.map((d) => d.iso))].sort();
    if (!dob) {
      const old = unique.filter((d) => d < birthCutoff);
      if (old.length && unique.length >= 3) dob = old[0];
    }
    const rest = unique.filter((d) => d !== dob && d !== issue && d !== expiry);
    if (!expiry && rest.length) {
      const latest = rest[rest.length - 1];
      if (!issue || latest > issue) {
        expiry = latest;
        rest.pop();
        how.push(`Latest date on the document (${expiry}) taken as the expiry date`);
      }
    }
    if (!issue && rest.length) {
      issue = rest[rest.length - 1];
      how.push(`Date before it (${issue}) taken as the issue date`);
    }
  }
  // A single date in the past with nothing else is an issue date, not an expiry.
  if (expiry && !issue && expiry < todayIso && dates.length === 1) {
    issue = expiry;
    expiry = null;
    how.push("Only one date, already in the past, so it's treated as the issue date");
  }
  return { issueDate: issue, expiryDate: expiry, dob, how };
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);

/** Is this person's name on the document? Both first and last name must appear as whole words (any order or line). */
export function nameOnDocument(name: string, text: string): boolean {
  const have = new Set(words(text));
  const parts = words(name).filter((w) => w.length > 1);
  if (parts.length < 2) return parts.every((p) => have.has(p));
  return have.has(parts[0]) && have.has(parts[parts.length - 1]);
}

/** Last name alone: useful to tell "probably them" from "definitely not them". */
export function lastNameOnDocument(name: string, text: string): boolean {
  const parts = words(name).filter((w) => w.length > 1);
  return !!parts.length && new Set(words(text)).has(parts[parts.length - 1]);
}
