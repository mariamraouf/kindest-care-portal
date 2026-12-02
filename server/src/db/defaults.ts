// The documents and training the agency tracks, taken from the Administrative SOP Manual
// (SOP-ADM-008 and 009) and the Policy and Procedure manual. Added on every deploy if missing,
// so a new system starts with the full list. Existing types are never changed here: the office
// edits them in Settings, Document types.
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "./index.js";

type T = typeof schema.documentTypes.$inferInsert;

export const DEFAULT_DOCUMENT_TYPES: T[] = [
  // ---- Staff: screening before hire (SOP-ADM-008) ----
  { code: "L2", name: "Level 2 background screening", appliesTo: "STAFF", validityMonths: 60, reminderDays: 90, blocksWork: true, requiredWithinDays: 0, rule: "Cleared through the Clearinghouse before hire. Pending is not cleared. Rescreen every 5 years." },
  { code: "LOCAL", name: "Local criminal records check", appliesTo: "STAFF", requiredWithinDays: 0, rule: "Certified by a law enforcement agency. Internet searches don't count." },
  { code: "AGMC", name: "APD Attestation of Good Moral Character", appliesTo: "STAFF", requiredWithinDays: 0, rule: "APD's own form, signed. Another agency's affidavit doesn't count." },
  { code: "EMPH", name: "Employment history check", appliesTo: "STAFF", requiredWithinDays: 0, rule: "Record the source, date, person contacted and result." },
  // ---- Staff: training (SOP-ADM-009) ----
  { code: "ZT", name: "Zero Tolerance training", appliesTo: "STAFF", validityMonths: 36, blocksWork: true, requiredWithinDays: 0, rule: "Before providing direct services. Repeat every 3 years." },
  { code: "HIPAA", name: "HIPAA training", appliesTo: "STAFF", validityMonths: 12, requiredWithinDays: 30, rule: "Within 30 days, then every year." },
  { code: "CPR", name: "CPR and First Aid", appliesTo: "STAFF", validityMonths: 24, blocksWork: true, requiredWithinDays: 90, rule: "Classroom with a certified trainer. Online-only cards don't count." },
  { code: "DCCC", name: "Direct Care Core Competencies", appliesTo: "STAFF", requiredWithinDays: 90, rule: "One time, within 90 days." },
  { code: "HIV", name: "HIV/AIDS Infection Control", appliesTo: "STAFF", requiredWithinDays: 90, rule: "One time, within 90 days." },
  { code: "RAWP", name: "Requirements for All Waiver Providers", appliesTo: "STAFF", requiredWithinDays: 90, rule: "One time, within 90 days. Office staff too." },
  { code: "SSWI", name: "Social Security Work Incentives", appliesTo: "STAFF", requiredWithinDays: 365, rule: "Within the first year. Counts toward in-service hours." },
  { code: "INSV", name: "Annual in-service hours (18)", appliesTo: "STAFF", validityMonths: 12, rule: "18 hours of job-related training every year." },
  { code: "MAV", name: "Medication administration validation", appliesTo: "STAFF", validityMonths: 12, blocksWork: true, rule: "Before giving or supervising medication. Validated every year by a nurse or physician." },
  { code: "BEP", name: "Behavioral Emergency Procedures", appliesTo: "STAFF", rule: "Within 30 days of serving someone who needs reactive strategies." },
  { code: "ICON", name: "iConnect training (Basics, Security/MFA, Central Record)", appliesTo: "STAFF", rule: "Before iConnect access is given." },
  // ---- Staff: driving ----
  { code: "DL", name: "Driver's license", appliesTo: "STAFF", blocksWork: true, rule: "Staff who drive clients." },
  { code: "AUTO", name: "Car insurance", appliesTo: "STAFF", blocksWork: true, rule: "Staff who drive clients." },
  // ---- Clients ----
  { code: "SP", name: "Support plan", appliesTo: "CLIENT", validityMonths: 12 },
  { code: "IP", name: "Implementation plan", appliesTo: "CLIENT", validityMonths: 12, rule: "Within 30 days of starting, then every year. Signed copy to the client, representative and WSC." },
  { code: "QS", name: "Quarterly summary", appliesTo: "CLIENT", rule: "Every support-plan quarter. The third one is the annual report." },
  { code: "MED", name: "Annual medical form", appliesTo: "CLIENT", validityMonths: 12, rule: "Filled in by the doctor every year." },
  { code: "CONSENT", name: "Informed consent for medication", appliesTo: "CLIENT", validityMonths: 12 },
  { code: "HOUSING", name: "Housing survey", appliesTo: "CLIENT", validityMonths: 12, rule: "Before moving in, then every year." },
  { code: "BASP", name: "Behavior Assessment and Support Plan", appliesTo: "CLIENT", validityMonths: 12, rule: "Must be on file before any behavior claim." },
  { code: "RIGHTS", name: "Bill of Rights review", appliesTo: "CLIENT", validityMonths: 12, rule: "Rights under s. 393.13 explained and signed." },
  { code: "RISK", name: "Risk assessment", appliesTo: "CLIENT", validityMonths: 12 },
  { code: "BACKUP", name: "Backup plan (receipt signed)", appliesTo: "CLIENT", validityMonths: 12 },
  { code: "RELEASE", name: "Consent to release information", appliesTo: "CLIENT", validityMonths: 12 },
  { code: "PRESC", name: "Prescription for skilled respite", appliesTo: "CLIENT", validityMonths: 12, rule: "Only when respite is skilled." },
  { code: "MCARD", name: "Medicaid card", appliesTo: "CLIENT" },
];

/** Adds any default type that isn't there yet (matched by code). Returns how many were added. */
export async function ensureDefaultTypes() {
  const added = await db.insert(schema.documentTypes).values(DEFAULT_DOCUMENT_TYPES).onConflictDoNothing({ target: schema.documentTypes.code }).returning();
  // Once only: types created before "needed by" and "rule" existed get the SOP values filled in.
  const flag = await db.query.appSettings.findFirst({ where: eq(schema.appSettings.key, "defaults:sop-rules") });
  if (!flag) {
    for (const t of DEFAULT_DOCUMENT_TYPES) {
      await db
        .update(schema.documentTypes)
        .set({ requiredWithinDays: t.requiredWithinDays ?? null, rule: t.rule ?? null })
        .where(and(eq(schema.documentTypes.code, t.code), isNull(schema.documentTypes.rule), isNull(schema.documentTypes.requiredWithinDays)));
    }
    await db.insert(schema.appSettings).values({ key: "defaults:sop-rules", value: { at: new Date().toISOString() } }).onConflictDoNothing();
  }
  return added.length;
}
