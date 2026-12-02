// Reading real-looking documents end to end: a phone photo of a licence, an insurance card image,
// and a scanned PDF. Every file here is made up.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { pool, db, schema } from "../src/db/index.js";
import { shutdownOcr } from "../src/services/extractText.js";
import { pickDates, nameOnDocument } from "../src/lib/docParse.js";
import { checkDocument } from "../src/lib/docChecks.js";
import { eq } from "drizzle-orm";

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (f: string) => path.join(here, "fixtures", f);
const app = createApp();
type Agent = ReturnType<typeof request.agent>;
let owner: Agent;
let tanya: Agent;
beforeAll(async () => {
  owner = request.agent(app);
  await owner.post("/api/auth/login").send({ email: "owner@example.com", password: "KindestCare2026" });
  tanya = request.agent(app);
  await tanya.post("/api/auth/login").send({ email: "tanya.brooks@example.com", password: "KindestCare2026" });
});
afterAll(async () => {
  await shutdownOcr();
  await pool.end();
});

describe("reading dates when OCR garbles the labels", () => {
  // The exact text OCR produced from the licence photo: "EXP" came out as "wee", "DOB" as "3008".
  const ocr = "FLORIDA DRIVER LICENSE\nwon B620-123-88-412-0\n1 BROOKS\n2 TANYA MARIE\n3008 04/12/1990\nsaiss 01/15/2025\nwee 01/15/2031\n9 CLASS E";
  it("sets aside the date of birth and orders the rest", () => {
    const p = pickDates(ocr, "2026-12-02");
    expect(p).toMatchObject({ issueDate: "2025-01-15", expiryDate: "2031-01-15", dob: "1990-04-12" });
  });
  it("finds a name split across lines", () => {
    expect(nameOnDocument("Tanya Brooks", ocr)).toBe(true);
    expect(nameOnDocument("Marcus Hill", ocr)).toBe(false);
  });
  it("reads labelled ranges and month names", () => {
    expect(pickDates("Policy period 06/01/2026 to 12/01/2026", "2026-05-01")).toMatchObject({ issueDate: "2026-06-01", expiryDate: "2026-12-01" });
    expect(pickDates("Completed: March 3, 2026\nExpires: 3 MAR 2028", "2026-12-02")).toMatchObject({ issueDate: "2026-03-03", expiryDate: "2028-03-03" });
  });
});

describe("accuracy checks", () => {
  const type = { code: "DL", name: "Driver's license", validityMonths: null, appliesTo: "STAFF" as const };
  const person = { kind: "STAFF" as const, name: "Tanya Brooks" };
  it("passes a good document", () => {
    const r = checkDocument({ type, person, issueDate: "2025-01-15", expiryDate: "2031-01-15", today: "2026-12-02", text: "DRIVER LICENSE BROOKS TANYA ISS 01/15/2025 EXP 01/15/2031", readMethod: "ocr", ocrConfidence: 0.8 });
    expect(r.status).toBe("passed");
  });
  it("fails a document with someone else's name, an expired date, or dates the wrong way round", () => {
    const wrongName = checkDocument({ type, person, issueDate: "2025-01-15", expiryDate: "2031-01-15", today: "2026-12-02", text: "DRIVER LICENSE HILL MARCUS", readMethod: "ocr", ocrConfidence: 0.8 });
    expect(wrongName.checks.find((c) => c.key === "person")?.status).toBe("fail");
    const expired = checkDocument({ type, person, issueDate: "2020-01-15", expiryDate: "2026-01-15", today: "2026-12-02" });
    expect(expired.checks.find((c) => c.key === "expired")?.status).toBe("fail");
    const backwards = checkDocument({ type, person, issueDate: "2031-01-15", expiryDate: "2025-01-15", today: "2026-12-02" });
    expect(backwards.checks.some((c) => c.key === "order" && c.status === "fail")).toBe(true);
  });
  it("warns when dates don't fit how long the document usually lasts", () => {
    const r = checkDocument({ type: { code: "CPR", name: "CPR and First Aid", validityMonths: 24, appliesTo: "STAFF" }, person, issueDate: "2026-01-01", expiryDate: "2031-01-01", today: "2026-12-02" });
    expect(r.checks.find((c) => c.key === "length")?.status).toBe("warn");
  });
});

describe("uploading real-looking files", () => {
  it("reads a phone photo of a driver's licence", async () => {
    const r = await owner.post("/api/documents/intake").attach("file", fx("fake_licence_photo.jpg"));
    expect(r.status).toBe(200);
    const tanyaStaff = await db.query.staff.findFirst({ where: eq(schema.staff.firstName, "Tanya") });
    expect(r.body.read.method).toBe("ocr");
    expect(r.body.suggestion).toMatchObject({ typeCode: "DL", personKind: "STAFF", personId: tanyaStaff!.id, issueDate: "2025-01-15", expiryDate: "2031-01-15" });
    expect(r.body.check.status).toBe("passed");
  });
  it("reads an insurance card image", async () => {
    const r = await owner.post("/api/documents/intake").attach("file", fx("fake_insurance_card.png"));
    expect(r.body.suggestion).toMatchObject({ typeCode: "AUTO", issueDate: "2026-11-15", expiryDate: "2027-05-15" });
    const marcus = await db.query.staff.findFirst({ where: eq(schema.staff.firstName, "Marcus") });
    expect(r.body.suggestion.personId).toBe(marcus!.id);
  });
  it("reads a scanned PDF with no text layer", async () => {
    const r = await owner.post("/api/documents/intake").attach("file", fx("fake_cpr_scan.pdf"));
    expect(r.body.read.method).toBe("ocr");
    expect(r.body.suggestion).toMatchObject({ typeCode: "CPR", issueDate: "2026-10-04", expiryDate: "2028-10-31" });
  });
  it("re-checks when someone changes a field, against the same file", async () => {
    const up = await owner.post("/api/documents/intake").attach("file", fx("fake_licence_photo.jpg"));
    const marcus = await db.query.staff.findFirst({ where: eq(schema.staff.firstName, "Marcus") });
    const r = await owner.post("/api/documents/check").send({ ...up.body.fields, staffId: marcus!.id, intakeId: up.body.intakeId });
    expect(r.body.checks.find((c: { key: string }) => c.key === "person").status).toBe("fail");
  });
  it("saves with the check result, and staff uploads wait for the office", async () => {
    const up = await tanya.post("/api/documents/intake").attach("file", fx("fake_licence_photo.jpg"));
    expect(up.body.suggestion.personKind).toBe("STAFF");
    const saved = await tanya.post("/api/documents/mine").send({ ...up.body.fields, intakeId: up.body.intakeId });
    expect(saved.status).toBe(200);
    expect(saved.body.verifiedAt).toBeNull();
    expect(saved.body.checkStatus).toBe("passed");
    const review = await owner.get("/api/documents?status=review");
    expect(review.body.some((d: { id: string }) => d.id === saved.body.id)).toBe(true);
  });
});

describe("dates typed in are compared with the document", () => {
  it("fails a mistyped expiry date and says what the document shows", async () => {
    const { checkDocument } = await import("../src/lib/docChecks.js");
    const r = checkDocument({
      type: { code: "DL", name: "Driver's license", validityMonths: null, appliesTo: "STAFF" },
      person: { kind: "STAFF", name: "Tanya Brooks" },
      issueDate: "2025-01-15",
      expiryDate: "2029-03-01",
      today: "2026-12-02",
      text: "DRIVER LICENSE\nTANYA BROOKS\nDOB 04/12/1990\nISS 01/15/2025\nEXP 01/15/2031",
      readMethod: "ocr",
      ocrConfidence: 0.8,
    });
    const c = r.checks.find((x) => x.key === "expiry_match")!;
    expect(c.status).toBe("fail");
    expect(c.detail).toContain("Jan 15, 2031");
    expect(r.checks.find((x) => x.key === "issue_match")!.status).toBe("ok");
    expect(r.status).toBe("needs_review");
  });
});
