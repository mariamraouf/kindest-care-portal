// Adding a document: read it, suggest the fields, check them, save it.
// Used by the upload screen, by staff uploading their own renewals, and by the OneDrive inbox folder.

import { randomUUID } from "node:crypto";
import { and, eq, isNull, ne } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { ai, type DocExtraction } from "./ai.js";
import { loadCandidates } from "./candidates.js";
import { extractDocumentText, type Extracted } from "./extractText.js";
import { checkDocument, type CheckResult } from "../lib/docChecks.js";
import { statusFor } from "../lib/docStatus.js";
import { today } from "../lib/dates.js";
import { linkRenewal } from "./documents.js";

// What was read from an upload is kept on the server for 30 minutes, so the checks can compare
// the fields against it while someone reviews them. It's never sent to the browser.
type Cached = { text: string; method: Extracted["method"]; confidence: number | null; userId: string; at: number };
const cache = new Map<string, Cached>();
const TTL = 30 * 60_000;
function sweep() {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > TTL) cache.delete(k);
}
export function readCache(intakeId: string | null | undefined, userId: string) {
  if (!intakeId) return null;
  const c = cache.get(intakeId);
  return c && c.userId === userId && Date.now() - c.at < TTL ? c : null;
}

export async function readAndSuggest(fileName: string, data: Buffer, opts: { userId: string; onlyStaffId?: string | null }) {
  sweep();
  const extracted = await extractDocumentText(fileName, data);
  const candidates = await loadCandidates();
  if (opts.onlyStaffId) {
    // Staff uploading their own document only ever match to themselves.
    candidates.clients = [];
    candidates.staff = candidates.staff.filter((s) => s.id === opts.onlyStaffId);
    candidates.types = candidates.types.filter((t) => t.appliesTo === "STAFF");
  }
  const suggestion: DocExtraction = await ai.extractDocument({ fileName, text: extracted.text, candidates });
  if (opts.onlyStaffId) {
    suggestion.personKind = "STAFF";
    suggestion.personId = opts.onlyStaffId;
  }
  const intakeId = randomUUID();
  cache.set(intakeId, { text: extracted.text, method: extracted.method, confidence: extracted.ocrConfidence, userId: opts.userId, at: Date.now() });
  return { intakeId, extracted, suggestion, candidates };
}

export type Fields = {
  typeId: string | null;
  clientId: string | null;
  staffId: string | null;
  issueDate: string | null;
  expiryDate: string | null;
};

/** Runs the accuracy check for a set of fields, against the uploaded file's text when there is one. */
export async function checkFields(f: Fields, read: { text: string; method: Extracted["method"]; confidence: number | null } | null, excludeDocId?: string): Promise<CheckResult> {
  const type = f.typeId ? await db.query.documentTypes.findFirst({ where: eq(schema.documentTypes.id, f.typeId) }) : null;
  let person: { kind: "CLIENT" | "STAFF"; name: string; code?: string | null } | null = null;
  if (f.staffId) {
    const s = await db.query.staff.findFirst({ where: eq(schema.staff.id, f.staffId) });
    if (s) person = { kind: "STAFF", name: `${s.firstName} ${s.lastName}` };
  } else if (f.clientId) {
    const c = await db.query.clients.findFirst({ where: eq(schema.clients.id, f.clientId) });
    if (c) person = { kind: "CLIENT", name: `${c.firstName} ${c.lastName}`, code: c.code };
  }
  let duplicateOf: { expiryDate: string | null } | null = null;
  if (f.typeId && (f.staffId || f.clientId)) {
    const owner = f.staffId ? eq(schema.documents.staffId, f.staffId) : eq(schema.documents.clientId, f.clientId!);
    const same = await db
      .select({ id: schema.documents.id, expiryDate: schema.documents.expiryDate, issueDate: schema.documents.issueDate })
      .from(schema.documents)
      .where(and(eq(schema.documents.typeId, f.typeId), owner, isNull(schema.documents.renewedById), excludeDocId ? ne(schema.documents.id, excludeDocId) : undefined));
    const dup = same.find((d) => d.expiryDate === f.expiryDate && d.issueDate === f.issueDate);
    if (dup) duplicateOf = { expiryDate: dup.expiryDate };
  }
  return checkDocument({
    type: type ? { code: type.code, name: type.name, validityMonths: type.validityMonths, appliesTo: type.appliesTo } : null,
    person,
    issueDate: f.issueDate,
    expiryDate: f.expiryDate,
    today: today(),
    text: read?.text ?? null,
    readMethod: read ? read.method : null,
    ocrConfidence: read?.confidence ?? null,
    duplicateOf,
  });
}

export async function saveChecked(
  f: Fields & { oneDriveUrl?: string | null; fileName?: string | null; notes?: string | null; aiConfidence?: number | null },
  opts: { read: { text: string; method: Extracted["method"]; confidence: number | null } | null; verifiedBy: string | null; source: "portal" | "staff" | "onedrive_inbox" },
) {
  if (!f.typeId) throw new Error("Choose a document type");
  if (!f.clientId && !f.staffId) throw new Error("Choose who this document belongs to");
  const type = await db.query.documentTypes.findFirst({ where: eq(schema.documentTypes.id, f.typeId) });
  if (!type) throw new Error("Choose a document type");
  const result = await checkFields(f, opts.read);
  const [d] = await db
    .insert(schema.documents)
    .values({
      typeId: f.typeId,
      clientId: f.clientId,
      staffId: f.staffId,
      title: type.name,
      fileName: f.fileName ?? null,
      oneDriveUrl: f.oneDriveUrl ?? null,
      issueDate: f.issueDate,
      expiryDate: f.expiryDate,
      notes: f.notes ?? null,
      status: statusFor({ expiryDate: f.expiryDate, issueDate: f.issueDate }, type, today()),
      readByAi: !!opts.read,
      aiConfidence: f.aiConfidence ?? null,
      readMethod: opts.read ? opts.read.method : "manual",
      checkStatus: result.status,
      checks: result.checks,
      source: opts.source,
      verifiedById: opts.verifiedBy,
      verifiedAt: opts.verifiedBy ? new Date() : null,
    })
    .returning();
  await linkRenewal(d.id);
  return { document: d, result };
}
