// The compliance rules the whole portal leans on. If one of these breaks, a deadline gets missed.
import { describe, it, expect } from "vitest";
import { statusFor, reminderDue, effectiveExpiry } from "../src/lib/docStatus.js";
import { criticalOralDeadline, writtenIncidentDeadline, weekStart, addDays } from "../src/lib/dates.js";
import { splitByPct } from "../src/lib/money.js";
import { mockProvider, classifyIncident } from "../src/services/ai.js";
import { planDueDates } from "../src/services/forms.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import tz from "dayjs/plugin/timezone.js";
dayjs.extend(utc);
dayjs.extend(tz);

const rules = { reminderDays: 40, urgentDays: 14, validityMonths: null };
const today = "2026-11-29";

describe("expiry ladder", () => {
  it("moves through valid, expiring, urgent and expired", () => {
    expect(statusFor({ expiryDate: "2027-03-01", issueDate: null }, rules, today)).toBe("VALID");
    expect(statusFor({ expiryDate: addDays(today, 40), issueDate: null }, rules, today)).toBe("EXPIRING");
    expect(statusFor({ expiryDate: addDays(today, 41), issueDate: null }, rules, today)).toBe("VALID");
    expect(statusFor({ expiryDate: addDays(today, 14), issueDate: null }, rules, today)).toBe("URGENT");
    expect(statusFor({ expiryDate: today, issueDate: null }, rules, today)).toBe("URGENT");
    expect(statusFor({ expiryDate: addDays(today, -1), issueDate: null }, rules, today)).toBe("EXPIRED");
  });
  it("works out expiry from the issue date when the type has a usual validity", () => {
    const r = { ...rules, validityMonths: 12 };
    expect(effectiveExpiry({ expiryDate: null, issueDate: "2025-11-13" }, r)).toBe("2026-11-13");
    expect(statusFor({ expiryDate: null, issueDate: "2025-11-13" }, r, today)).toBe("EXPIRED");
  });
  it("treats a renewed copy as renewed, whatever its date", () => {
    expect(statusFor({ expiryDate: "2020-01-01", issueDate: null, renewedById: "x" }, rules, today)).toBe("RENEWED");
  });
  it("reminds at the threshold and then weekly, never for valid documents", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(reminderDue("VALID", null, now)).toBe(false);
    expect(reminderDue("EXPIRING", null, now)).toBe(true);
    expect(reminderDue("EXPIRING", new Date("2026-11-25T12:00:00Z"), now)).toBe(false);
    expect(reminderDue("EXPIRING", new Date("2026-11-22T12:00:00Z"), now)).toBe(true);
  });
});

describe("APD incident deadlines (Florida time)", () => {
  const at = (local: string) => dayjs.tz(local, "America/New_York").toDate();
  const fmt = (d: Date) => dayjs(d).tz("America/New_York").format("YYYY-MM-DD HH:mm");
  it("critical in the daytime: 1 hour", () => {
    expect(fmt(criticalOralDeadline(at("2026-12-02 14:15")))).toBe("2026-12-02 15:15");
  });
  it("critical between 8 p.m. and 8 a.m.: 9 a.m. next morning", () => {
    expect(fmt(criticalOralDeadline(at("2026-12-02 21:30")))).toBe("2026-12-03 09:00");
    expect(fmt(criticalOralDeadline(at("2026-12-03 02:10")))).toBe("2026-12-03 09:00");
  });
  it("written form: end of the next business day, skipping weekends and holidays", () => {
    expect(fmt(writtenIncidentDeadline(at("2026-12-02 10:00")))).toBe("2026-12-03 23:59"); // Wed -> Thu
    expect(fmt(writtenIncidentDeadline(at("2026-12-04 10:00")))).toBe("2026-12-07 23:59"); // Fri -> Mon
    expect(fmt(writtenIncidentDeadline(at("2026-11-25 10:00")))).toBe("2026-11-27 23:59"); // Wed -> Fri (Thanksgiving)
    expect(fmt(writtenIncidentDeadline(at("2026-12-24 10:00")))).toBe("2026-12-28 23:59"); // Christmas Fri -> Mon
  });
});

describe("rent split", () => {
  it("always adds back up to the exact total", () => {
    const parts = splitByPct(28052, [33.33, 33.33]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(Math.round(28052 * 0.6666));
    const full = splitByPct(10000, [33.34, 33.33, 33.33]);
    expect(full.reduce((a, b) => a + b, 0)).toBe(10000);
  });
});

describe("weeks and plan dates", () => {
  it("finds the Monday of a week", () => {
    expect(weekStart("2026-11-29")).toBe("2026-11-23"); // Sunday
    expect(weekStart("2026-11-23")).toBe("2026-11-23");
  });
  it("puts quarterly summaries at the end of each plan quarter", () => {
    const d = planDueDates("2026-04-10", "2026-11-29");
    expect(d.filter((x) => x.kind === "QUARTERLY_SUMMARY").map((x) => x.due)).toEqual(["2026-07-09", "2026-10-09", "2027-01-09", "2027-04-09"]);
    expect(d.find((x) => x.kind === "QUARTERLY_SUMMARY" && x.due === "2027-01-09")?.label).toContain("annual");
  });
});

describe("AI rules (offline)", () => {
  const candidates = {
    clients: [{ id: "c1", code: "JD01", name: "James Dawson" }],
    staff: [{ id: "s1", name: "Tanya Brooks", email: "tanya@example.com" }],
    types: [
      { code: "QS", name: "Quarterly summary", appliesTo: "CLIENT" as const },
      { code: "DL", name: "Driver's license", appliesTo: "STAFF" as const },
    ],
  };
  it("reads the agency's file name pattern", async () => {
    const r = await mockProvider.extractDocument({ fileName: "JD01_QS_03-01-2026_IC.pdf", text: "", candidates });
    expect(r).toMatchObject({ personKind: "CLIENT", personId: "c1", typeCode: "QS", issueDate: "2026-03-01" });
  });
  it("finds a staff licence and its expiry date in the text", async () => {
    const r = await mockProvider.extractDocument({ fileName: "scan.pdf", text: "STATE OF FLORIDA DRIVER LICENSE\nBROOKS, TANYA\nEXP 11/13/2027", candidates });
    expect(r).toMatchObject({ personKind: "STAFF", personId: "s1", typeCode: "DL", expiryDate: "2027-11-13" });
  });
  it("classifies anything about abuse as critical", () => {
    expect(classifyIncident("I think his brother hit him").severity).toBe("CRITICAL");
    expect(classifyIncident("She slipped in the kitchen, no injury").severity).toBe("REPORTABLE");
    expect(classifyIncident("Police were called to the home").severity).toBe("CRITICAL");
  });
  it("flags logs with no authorization, bad times and thin notes", async () => {
    const auth = [{ service: "Supported Living", startDate: "2026-01-01", endDate: "2026-12-31" }];
    const base = { clientCode: "JD01", clientGoals: "Cook a simple meal", authorized: auth };
    const r = await mockProvider.reviewWeek({
      staffName: "Tanya",
      logs: [
        { ...base, id: "a", date: "2026-11-16", service: "Supported Living", timeIn: "09:00", timeOut: "12:00", notes: "Helped him cook a simple meal of pasta and he measured the ingredients himself with two prompts today." },
        { ...base, id: "b", date: "2026-11-17", service: "Respite", timeIn: "09:00", timeOut: "12:00", notes: "Good day." },
        { ...base, id: "c", date: "2026-11-18", service: "Supported Living", timeIn: "12:00", timeOut: "10:00", notes: "Helped him cook a simple meal and plan the shopping list for the week with very few prompts." },
      ],
    });
    const byLog = (id: string) => r.issues.filter((i) => i.logId === id).length;
    expect(byLog("a")).toBe(0);
    expect(byLog("b")).toBe(2); // no SA for Respite + note too short
    expect(byLog("c")).toBe(1); // time out before time in
  });
});

describe("licence abbreviations", () => {
  it("reads ISS and EXP dates off a licence", async () => {
    const r = await mockProvider.extractDocument({
      fileName: "photo.pdf",
      text: "DRIVER LICENSE\nBROOKS, TANYA\nISS 01/15/2025\nEXP 01/15/2031",
      candidates: { clients: [], staff: [{ id: "s1", name: "Tanya Brooks" }], types: [{ code: "DL", name: "Driver's license", appliesTo: "STAFF" }] },
    });
    expect(r.issueDate).toBe("2025-01-15");
    expect(r.expiryDate).toBe("2031-01-15");
  });
});

describe("SOP checks added after reading the manual", () => {
  it("counts business days for the Clearinghouse deadline, skipping weekends and holidays", async () => {
    const { addBusinessDays } = await import("../src/lib/dates.js");
    // Fri Dec 18 2026 + 10 business days: skips two weekends and Christmas (Fri Dec 25) and New Year's Day (Fri Jan 1)
    expect(addBusinessDays("2026-12-18", 10)).toBe("2027-01-05");
  });
  it("fails a CPR card that looks online-only", async () => {
    const { checkDocument } = await import("../src/lib/docChecks.js");
    const r = checkDocument({
      type: { code: "CPR", name: "CPR and First Aid", validityMonths: 24, appliesTo: "STAFF" },
      person: { kind: "STAFF", name: "Jerome Carter" },
      issueDate: "2026-10-04", expiryDate: "2028-10-04", today: "2026-12-02",
      text: "JEROME CARTER completed Adult CPR/AED Online course 10/04/2026 expires 10/04/2028", readMethod: "text",
    });
    expect(r.checks.find((c) => c.key === "cpr_online")?.status).toBe("fail");
  });
});
