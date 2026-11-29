import { Router } from "express";
import { z } from "zod";
import multer from "multer";
import { eq, and, desc, asc, inArray, isNotNull, type SQL } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { h, parse, notFound, badRequest, forbidden, zOptDay, zOptText } from "../lib/http.js";
import { requireCap, userCan } from "../auth/session.js";
import { audit } from "../lib/audit.js";
import { statusFor, daysLeft, effectiveExpiry } from "../lib/docStatus.js";
import { today } from "../lib/dates.js";
import { ai } from "../services/ai.js";
import { loadCandidates } from "../services/candidates.js";
import { extractText } from "../services/extractText.js";
import { linkRenewal, suggestedFileName } from "../services/documents.js";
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
  title: z.string().trim().optional(),
  fileName: zOptText,
  oneDriveUrl: zOptText,
  issueDate: zOptDay,
  expiryDate: zOptDay,
  readByAi: z.boolean().optional(),
  aiConfidence: z.number().nullable().optional(),
  notes: zOptText,
});

async function saveDocument(b: z.infer<typeof DocBody>, verifiedBy: string | null) {
  if (!b.clientId && !b.staffId) throw badRequest("Choose who this document belongs to");
  const type = await db.query.documentTypes.findFirst({ where: eq(schema.documentTypes.id, b.typeId) });
  if (!type) throw badRequest("Choose a document type");
  const status = statusFor({ expiryDate: b.expiryDate ?? null, issueDate: b.issueDate ?? null }, type, today());
  const [d] = await db
    .insert(schema.documents)
    .values({
      ...b,
      title: b.title || type.name,
      status,
      verifiedById: verifiedBy,
      verifiedAt: verifiedBy ? new Date() : null,
    })
    .returning();
  await linkRenewal(d.id);
  return d;
}

documents.post("/documents", requireCap("documents.write"), h(async (req) => {
  const b = parse(DocBody, req.body);
  const d = await saveDocument(b, req.user!.id);
  await audit(req, "create", "document", d.id);
  return d;
}));

documents.patch("/documents/:id", requireCap("documents.write"), h(async (req) => {
  const b = parse(DocBody.partial(), req.body);
  const cur = await db.query.documents.findFirst({ where: eq(schema.documents.id, String(req.params.id)), with: { type: true } });
  if (!cur) throw notFound("Document");
  const merged = { ...cur, ...b };
  const type = b.typeId ? await db.query.documentTypes.findFirst({ where: eq(schema.documentTypes.id, b.typeId) }) : cur.type;
  const status = statusFor(merged, type!, today());
  const [d] = await db.update(schema.documents).set({ ...b, status, lastReminderAt: null }).where(eq(schema.documents.id, cur.id)).returning();
  await linkRenewal(d.id);
  await audit(req, "update", "document", d.id, { fields: Object.keys(b) });
  return d;
}));

documents.post("/documents/:id/verify", requireCap("documents.write"), h(async (req) => {
  const [d] = await db
    .update(schema.documents)
    .set({ verifiedById: req.user!.id, verifiedAt: new Date() })
    .where(eq(schema.documents.id, String(req.params.id)))
    .returning();
  if (!d) throw notFound("Document");
  await audit(req, "verify", "document", d.id);
  return d;
}));

documents.delete("/documents/:id", requireCap("documents.write"), h(async (req) => {
  const id = String(req.params.id);
  await db.update(schema.documents).set({ renewedById: null }).where(eq(schema.documents.renewedById, id));
  await db.delete(schema.documents).where(eq(schema.documents.id, id));
  await audit(req, "delete", "document", id);
  return { ok: true };
}));

/**
 * Step 1 of adding a document: upload the file. The AI reads it and suggests the type, person and dates.
 * Nothing is saved until someone confirms (step 2, POST /documents).
 * Staff can upload their own renewals; the office checks them.
 */
documents.post("/documents/intake", upload.single("file"), h(async (req) => {
  const isOffice = userCan(req, "documents.write");
  if (!isOffice && !req.user?.staffId) throw forbidden();
  if (!req.file) throw badRequest("Choose a file to upload");
  const text = await extractText(req.file.originalname, req.file.buffer);
  const candidates = await loadCandidates();
  if (!isOffice) {
    // Staff only ever match to themselves.
    candidates.clients = [];
    candidates.staff = candidates.staff.filter((s) => s.id === req.user!.staffId);
  }
  const suggestion = await ai.extractDocument({ fileName: req.file.originalname, text, candidates });
  if (!isOffice) {
    suggestion.personKind = "STAFF";
    suggestion.personId = req.user!.staffId;
  }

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
    const item = await oneDrive.upload(folder, fileName, req.file.buffer);
    oneDriveUrl = item.webUrl;
  }
  await audit(req, "upload", "document_intake", null, { fileName: req.file.originalname, matched: !!suggestion.personId });
  return { suggestion, fileName, oneDriveUrl, textFound: text.length > 0, aiName: ai.name };
}));

/** Staff confirm their own upload; it's saved unverified for the office to check. */
documents.post("/documents/mine", h(async (req) => {
  if (!req.user?.staffId) throw forbidden();
  const b = parse(DocBody, req.body);
  const d = await saveDocument({ ...b, staffId: req.user.staffId, clientId: null }, null);
  await audit(req, "create", "document", d.id, { byStaff: true });
  return d;
}));
