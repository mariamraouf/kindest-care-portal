import { Router } from "express";
import { z } from "zod";
import multer from "multer";
import { eq, and, desc, asc, inArray, isNotNull, isNull, or, type SQL } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { h, parse, notFound, badRequest, forbidden, zOptDay, zOptText } from "../lib/http.js";
import { requireCap, userCan } from "../auth/session.js";
import { audit } from "../lib/audit.js";
import { statusFor, daysLeft, effectiveExpiry } from "../lib/docStatus.js";
import { today, addMonths } from "../lib/dates.js";
import { ai } from "../services/ai.js";
import { linkRenewal, suggestedFileName } from "../services/documents.js";
import { readAndSuggest, checkFields, saveChecked, readCache } from "../services/documentIntake.js";
import { ensureTask } from "../services/notify.js";
import { oneDrive } from "../services/onedrive.js";
import { docStatusEnum, personKindEnum } from "../db/schema.js";

export const documents = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const extras = <T extends { type: { reminderDays: number; urgentDays: number; validityMonths: number | null }; expiryDate: string | null; issueDate: string | null }>(d: T) => {
  const t = today();
  return { ...d, daysLeft: daysLeft(d, d.type, t), effectiveExpiry: effectiveExpiry(d, d.type) };
};

// ---------- Document types (settings) ----------

documents.get("/document-types", h(async () =>
  db.select().from(schema.documentTypes).orderBy(asc(schema.documentTypes.appliesTo), asc(schema.documentTypes.name)),
));

const TypeBody = z.object({
  code: z.string().trim().min(1).max(10).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1),
  appliesTo: z.enum(personKindEnum.enumValues),
  validityMonths: z.coerce.number().int().positive().nullable().optional(),
  reminderDays: z.coerce.number().int().min(1).max(365).default(40),
  urgentDays: z.coerce.number().int().min(0).max(120).default(14),
  blocksWork: z.boolean().default(false),
  requiredWithinDays: z.coerce.number().int().min(0).max(730).nullable().optional(),
  rule: zOptText,
  active: z.boolean().optional(),
});

documents.post("/document-types", requireCap("settings.manage"), h(async (req) => {
  const [t] = await db.insert(schema.documentTypes).values(parse(TypeBody, req.body)).returning();
  await audit(req, "create", "document_type", t.id);
  return t;
}));
documents.patch("/document-types/:id", requireCap("settings.manage"), h(async (req) => {
  const [t] = await db.update(schema.documentTypes).set(parse(TypeBody.partial(), req.body)).where(eq(schema.documentTypes.id, String(req.params.id))).returning();
  if (!t) throw notFound("Document type");
  await audit(req, "update", "document_type", t.id);
  return t;
}));

// ---------- Documents ----------

documents.get("/documents", requireCap("documents.read"), h(async (req) => {
  const conds: SQL[] = [];
  const status = String(req.query.status ?? "");
  if (status === "attention") conds.push(inArray(schema.documents.status, ["EXPIRED", "URGENT", "EXPIRING"]));
  else if (status === "review") conds.push(or(eq(schema.documents.checkStatus, "needs_review"), isNull(schema.documents.verifiedAt))!);
  else if (status && (docStatusEnum.enumValues as readonly string[]).includes(status)) conds.push(eq(schema.documents.status, status as never));
  if (req.query.typeId) conds.push(eq(schema.documents.typeId, String(req.query.typeId)));
  if (req.query.kind === "CLIENT") conds.push(isNotNull(schema.documents.clientId));
  if (req.query.kind === "STAFF") conds.push(isNotNull(schema.documents.staffId));
  if (req.query.renewed !== "1") conds.push(inArray(schema.documents.status, ["VALID", "EXPIRING", "URGENT", "EXPIRED", "NO_EXPIRY"]));
  const rows = await db.query.documents.findMany({
    where: conds.length ? and(...conds) : undefined,
    with: { type: true, client: { columns: { id: true, code: true } }, staff: { columns: { id: true, firstName: true, lastName: true } } },
    orderBy: [asc(schema.documents.expiryDate), desc(schema.documents.createdAt)],
    limit: 1000,
  });
  return rows.map(extras).sort((a, b) => (a.daysLeft ?? 99999) - (b.daysLeft ?? 99999));
}));

/** A staff member's own documents. */
documents.get("/documents/mine", h(async (req) => {
  if (!req.user?.staffId) return [];
  const rows = await db.query.documents.findMany({
    where: eq(schema.documents.staffId, req.user.staffId),
    with: { type: true },
    orderBy: [asc(schema.documents.expiryDate)],
  });
  return rows.filter((d) => d.status !== "RENEWED").map(extras);
}));

const DocBody = z.object({
  typeId: z.string(),
  clientId: z.string().nullable().optional(),
  staffId: z.string().nullable().optional(),
  fileName: zOptText,
  oneDriveUrl: zOptText,
  issueDate: zOptDay,
  expiryDate: zOptDay,
  aiConfidence: z.number().nullable().optional(),
  notes: zOptText,
  intakeId: z.string().nullable().optional(), // links the save to the uploaded file, so the checks can compare against it
});

/** Office adds a document. The person saving it has looked at the checks, so it's marked as checked. */
documents.post("/documents", requireCap("documents.write"), h(async (req) => {
  const b = parse(DocBody, req.body);
  const read = readCache(b.intakeId, req.user!.id);
  try {
    const { document, result } = await saveChecked(
      { ...b, clientId: b.clientId ?? null, staffId: b.staffId ?? null, issueDate: b.issueDate ?? null, expiryDate: b.expiryDate ?? null },
      { read, verifiedBy: req.user!.id, source: "portal" },
    );
    await audit(req, "create", "document", document.id, { check: result.status });
    return { ...document, check: result };
  } catch (e) {
    throw badRequest((e as Error).message);
  }
}));

documents.patch("/documents/:id", requireCap("documents.write"), h(async (req) => {
  const b = parse(DocBody.partial(), req.body);
  const cur = await db.query.documents.findFirst({ where: eq(schema.documents.id, String(req.params.id)), with: { type: true } });
  if (!cur) throw notFound("Document");
  const merged = { ...cur, ...b };
  const type = b.typeId ? await db.query.documentTypes.findFirst({ where: eq(schema.documentTypes.id, b.typeId) }) : cur.type;
  const status = statusFor(merged, type!, today());
  const check = await checkFields(
    { typeId: merged.typeId, clientId: merged.clientId ?? null, staffId: merged.staffId ?? null, issueDate: merged.issueDate ?? null, expiryDate: merged.expiryDate ?? null },
    null,
    cur.id,
  );
  const { intakeId: _i, ...fields } = b;
  const [d] = await db
    .update(schema.documents)
    .set({ ...fields, status, lastReminderAt: null, checks: check.checks, checkStatus: check.status })
    .where(eq(schema.documents.id, cur.id))
    .returning();
  await linkRenewal(d.id);
  await audit(req, "update", "document", d.id, { fields: Object.keys(fields) });
  return d;
}));

documents.post("/documents/:id/verify", requireCap("documents.write"), h(async (req) => {
  const [d] = await db
    .update(schema.documents)
    .set({ verifiedById: req.user!.id, verifiedAt: new Date(), checkStatus: "passed" })
    .where(eq(schema.documents.id, String(req.params.id)))
    .returning();
  if (!d) throw notFound("Document");
  await db.update(schema.tasks).set({ status: "DONE", completedAt: new Date() }).where(eq(schema.tasks.sourceKey, `doccheck:${d.id}`));
  await audit(req, "verify", "document", d.id);
  return d;
}));

documents.delete("/documents/:id", requireCap("documents.write"), h(async (req) => {
  const id = String(req.params.id);
  const cur = await db.query.documents.findFirst({ where: eq(schema.documents.id, id) });
  if (!cur) throw notFound("Document");
  // Medicaid records are kept 5 years (SOP-ADM-010). Removing it from the portal keeps a copy in the archive.
  await db.insert(schema.archivedRecords).values({ entity: "document", entityId: id, data: cur, removedById: req.user!.id, keepUntil: addMonths(today(), 60) });
  await db.update(schema.documents).set({ renewedById: null }).where(eq(schema.documents.renewedById, id));
  await db.delete(schema.documents).where(eq(schema.documents.id, id));
  await audit(req, "delete", "document", id);
  return { ok: true };
}));

/**
 * Step 1 of adding a document: upload the file. It's read on this server (text or OCR), the fields are
 * suggested, and the accuracy check runs. Nothing is saved until someone confirms.
 */
documents.post("/documents/intake", upload.single("file"), h(async (req) => {
  const isOffice = userCan(req, "documents.write");
  if (!isOffice && !req.user?.staffId) throw forbidden();
  if (!req.file) throw badRequest("Choose a file to upload");
  const { intakeId, extracted, suggestion, candidates } = await readAndSuggest(req.file.originalname, req.file.buffer, {
    userId: req.user!.id,
    onlyStaffId: isOffice ? null : req.user!.staffId,
  });
  const typeId = suggestion.typeCode ? ((await db.query.documentTypes.findFirst({ where: eq(schema.documentTypes.code, suggestion.typeCode) }))?.id ?? null) : null;
  const fields = {
    typeId,
    clientId: suggestion.personKind === "CLIENT" ? suggestion.personId : null,
    staffId: suggestion.personKind === "STAFF" ? suggestion.personId : null,
    issueDate: suggestion.issueDate,
    expiryDate: suggestion.expiryDate,
  };
  const check = await checkFields(fields, { text: extracted.text, method: extracted.method, confidence: extracted.ocrConfidence });

  let oneDriveUrl: string | null = null;
  let fileName = req.file.originalname;
  if (oneDrive.configured() && suggestion.typeCode && suggestion.personId) {
    const client = candidates.clients.find((c) => c.id === suggestion.personId);
    const st = await db.query.staff.findFirst({ where: eq(schema.staff.id, suggestion.personId) });
    const ext = (req.file.originalname.match(/\.[a-z0-9]+$/i)?.[0] ?? ".pdf").toLowerCase();
    fileName = suggestedFileName({
      personKind: suggestion.personKind ?? "CLIENT",
      clientCode: client?.code,
      staffName: st ? { first: st.firstName, last: st.lastName } : null,
      typeCode: suggestion.typeCode,
      date: suggestion.issueDate ?? suggestion.expiryDate,
      ext,
    });
    const folder = suggestion.personKind === "CLIENT" ? `Kindest Care/Clients/${client?.code ?? "Unsorted"}` : `Kindest Care/Staff/${st ? `${st.lastName}, ${st.firstName}` : "Unsorted"}`;
    try {
      const item = await oneDrive.upload(folder, fileName, req.file.buffer);
      oneDriveUrl = item.webUrl;
    } catch (e) {
      console.error("OneDrive upload failed", (e as Error).message);
    }
  }
  await audit(req, "upload", "document_intake", null, { fileName: req.file.originalname, matched: !!suggestion.personId, read: extracted.method });
  return {
    intakeId,
    suggestion,
    fields,
    fileName,
    oneDriveUrl,
    read: { method: extracted.method, confidence: extracted.ocrConfidence, pages: extracted.pages },
    check,
    aiName: ai.name,
  };
}));

/** Re-runs the accuracy check while someone edits the fields. */
documents.post("/documents/check", h(async (req) => {
  const isOffice = userCan(req, "documents.write");
  if (!isOffice && !req.user?.staffId) throw forbidden();
  const b = parse(DocBody.partial(), req.body);
  const read = readCache(b.intakeId, req.user!.id);
  return checkFields(
    {
      typeId: b.typeId ?? null,
      clientId: isOffice ? (b.clientId ?? null) : null,
      staffId: isOffice ? (b.staffId ?? null) : req.user!.staffId,
      issueDate: b.issueDate ?? null,
      expiryDate: b.expiryDate ?? null,
    },
    read,
  );
}));

/** Staff add their own document; it's saved unchecked for the office to confirm. */
documents.post("/documents/mine", h(async (req) => {
  if (!req.user?.staffId) throw forbidden();
  const b = parse(DocBody, req.body);
  const read = readCache(b.intakeId, req.user.id);
  try {
    const { document, result } = await saveChecked(
      { ...b, staffId: req.user.staffId, clientId: null, issueDate: b.issueDate ?? null, expiryDate: b.expiryDate ?? null },
      { read, verifiedBy: null, source: "staff" },
    );
    await ensureTask({
      sourceKey: `doccheck:${document.id}`,
      title: `Check ${req.user.name}'s new ${document.title.toLowerCase()}`,
      description: result.status === "passed" ? "All checks passed. Open it and confirm." : "Some checks need a look.",
      tag: "Staff",
      priority: result.status === "passed" ? "NORMAL" : "HIGH",
      link: `/staff/${req.user.staffId}`,
    });
    await audit(req, "create", "document", document.id, { byStaff: true, check: result.status });
    return { ...document, check: result };
  } catch (e) {
    throw badRequest((e as Error).message);
  }
}));
