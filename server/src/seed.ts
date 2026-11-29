// Example data for development and demos. Every name, ID and address here is made up.
// Run: npm run db:seed   (refuses to run in production)
import { sql } from "drizzle-orm";
import { db, pool, schema } from "./db/index.js";
import { hashPassword } from "./auth/session.js";
import { addDays, addMonths, today, weekStart, monthStart } from "./lib/dates.js";
import { env } from "./env.js";
import { runJob } from "./jobs/scheduler.js";
import { computeSplit } from "./services/rent.js";
import { createIncident } from "./services/incidents.js";

if (env.NODE_ENV === "production" && !env.DEMO_MODE && process.env.ALLOW_SEED !== "yes") {
  console.error("Refusing to seed example data in production.");
  process.exit(1);
}

const T = today();
const d = (days: number) => addDays(T, days);
const DEMO_PASSWORD = "KindestCare2026";

async function reset() {
  const tables = [
    "audit_logs", "notifications", "job_runs", "chat_messages", "channel_members", "chat_channels", "tasks",
    "iconnect_entries", "qa_reviews", "inbound_emails", "correction_requests", "log_reviews", "service_logs",
    "rent_shares", "email_outbox", "utility_bills", "rent_periods", "incidents", "form_tasks",
    "service_authorizations", "documents", "document_types", "users", "clients", "homes", "staff",
  ];
  await db.execute(sql.raw(`TRUNCATE ${tables.join(", ")} RESTART IDENTITY CASCADE`));
}

async function main() {
  // SEED_IF_EMPTY=yes: used by the demo deploy, so a restart never wipes what testers changed.
  if (process.env.SEED_IF_EMPTY === "yes") {
    const existing = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
    if (existing.length) {
      console.log("Example data already there, leaving it as it is.");
      return;
    }
  }
  await reset();

  // ---------- Document types (from the agency's SOP manual) ----------
  const types = await db
    .insert(schema.documentTypes)
    .values([
      { code: "DL", name: "Driver's license", appliesTo: "STAFF", blocksWork: true },
      { code: "AUTO", name: "Car insurance", appliesTo: "STAFF", blocksWork: true },
      { code: "MAV", name: "Medication administration validation", appliesTo: "STAFF", validityMonths: 12, blocksWork: true },
      { code: "CPR", name: "CPR and First Aid", appliesTo: "STAFF", validityMonths: 24, blocksWork: true },
      { code: "L2", name: "Level 2 background screening", appliesTo: "STAFF", validityMonths: 60, reminderDays: 90, blocksWork: true },
      { code: "HIPAA", name: "HIPAA training", appliesTo: "STAFF", validityMonths: 12 },
      { code: "ZT", name: "Zero Tolerance training", appliesTo: "STAFF", validityMonths: 36 },
      { code: "DCCC", name: "Direct Care Core Competencies", appliesTo: "STAFF" },
      { code: "INSV", name: "Annual in-service hours (18)", appliesTo: "STAFF", validityMonths: 12 },
      { code: "SP", name: "Support plan", appliesTo: "CLIENT", validityMonths: 12 },
      { code: "IP", name: "Implementation plan", appliesTo: "CLIENT", validityMonths: 12 },
      { code: "QS", name: "Quarterly summary", appliesTo: "CLIENT" },
      { code: "MED", name: "Annual medical form", appliesTo: "CLIENT", validityMonths: 12 },
      { code: "CONSENT", name: "Informed consent for medication", appliesTo: "CLIENT", validityMonths: 12 },
      { code: "HOUSING", name: "Housing survey", appliesTo: "CLIENT", validityMonths: 12 },
      { code: "BASP", name: "Behavior Assessment and Support Plan", appliesTo: "CLIENT", validityMonths: 12 },
      { code: "MCARD", name: "Medicaid card", appliesTo: "CLIENT" },
    ])
    .returning();
  const type = (code: string) => types.find((t) => t.code === code)!.id;

  // ---------- Staff ----------
  const staff = await db
    .insert(schema.staff)
    .values([
      { firstName: "Tanya", lastName: "Brooks", email: "tanya.brooks@example.com", phone: "727-555-0141", hireDate: "2022-03-14", level2ScreenedOn: "2022-02-20" },
      { firstName: "Marcus", lastName: "Hill", email: "marcus.hill@example.com", phone: "727-555-0172", hireDate: "2023-07-01", level2ScreenedOn: "2023-06-10" },
      { firstName: "Denise", lastName: "Alvarez", email: "denise.alvarez@example.com", phone: "727-555-0118", hireDate: "2021-11-08", level2ScreenedOn: "2021-10-15" },
      { firstName: "Jerome", lastName: "Carter", email: "jerome.carter@example.com", phone: "727-555-0193", hireDate: "2024-09-16", level2ScreenedOn: "2024-08-30" },
      { firstName: "Alicia", lastName: "Nguyen", title: "Live-in Aide", email: "alicia.nguyen@example.com", phone: "727-555-0127", hireDate: "2020-05-04", level2ScreenedOn: "2020-04-12" },
    ])
    .returning();
  const [tanya, marcus, denise, jerome, alicia] = staff;

  // ---------- Users ----------
  const pw = await hashPassword(DEMO_PASSWORD);
  const users = await db
    .insert(schema.users)
    .values([
      { email: "owner@example.com", name: "Agency Owner", role: "ADMIN", passwordHash: pw },
      { email: "mariam@example.com", name: "Mariam", role: "ADMIN", passwordHash: pw },
      { email: "office@example.com", name: "Office Manager", role: "OFFICE_MANAGER", passwordHash: pw },
      { email: "qa@example.com", name: "Compliance Lead", role: "COMPLIANCE", passwordHash: pw },
      { email: "billing@example.com", name: "Billing Specialist", role: "BILLING", passwordHash: pw },
      { email: "tanya.brooks@example.com", name: "Tanya Brooks", role: "STAFF", passwordHash: pw, staffId: tanya.id },
      { email: "marcus.hill@example.com", name: "Marcus Hill", role: "STAFF", passwordHash: pw, staffId: marcus.id },
      { email: "denise.alvarez@example.com", name: "Denise Alvarez", role: "STAFF", passwordHash: pw, staffId: denise.id },
      { email: "entry@example.com", name: "Data Entry", role: "DATA_ENTRY", passwordHash: pw },
    ])
    .returning();
  const owner = users[0];
  const officeMgr = users[2];
  const entry = users.find((u) => u.role === "DATA_ENTRY")!;

  // ---------- Homes ----------
  const homes = await db
    .insert(schema.homes)
    .values([
      {
        name: "22nd Ave Home",
        address: "4410 22nd Ave N, St. Petersburg, FL 33713",
        landlordName: "Bayview Rentals",
        rentPortalUrl: "https://example.com/rent-portal",
        monthlyRent: "2100.00",
        agencySharePct: "33.34",
        utilityAccounts: [
          { kind: "ELECTRIC", provider: "Duke Energy", account: "9100234455", billsByEmail: true },
          { kind: "WATER", provider: "City of St. Petersburg Utilities", account: "WS-77120", billsByEmail: false, requestEmail: "utilitybilling@example.com" },
        ],
      },
      {
        name: "Gulf Blvd Apartment",
        address: "1180 Gulf Blvd Apt 4, Clearwater, FL 33767",
        landlordName: "Sandpiper Property Group",
        rentPortalUrl: "https://example.com/rent-portal-2",
        monthlyRent: "1650.00",
        agencySharePct: "0",
        utilityAccounts: [{ kind: "ELECTRIC", provider: "Duke Energy", account: "9100877001", billsByEmail: true }],
      },
    ])
    .returning();
  const [home1, home2] = homes;

  // ---------- Clients ----------
  const planStart = (monthsAgo: number, dayOffset = 0) => addDays(addMonths(T, -monthsAgo), dayOffset);
  const clients = await db
    .insert(schema.clients)
    .values([
      {
        code: "JD01", firstName: "James", lastName: "Dawson", dateOfBirth: "1988-04-12", medicaidId: "FL-0000-1111",
        services: ["Supported Living", "Personal Supports"], homeId: home1.id, rentSharePct: "33.33",
        supportCoordinatorName: "Karen Ortiz", supportCoordinatorEmail: "k.ortiz@example.com",
        repPayeeName: "Sunrise Payee Services", repPayeeEmail: "payee.jd01@example.com",
        supportPlanStart: planStart(8, 12), supportPlanEnd: addDays(planStart(8, 12), 364),
        goals: "Cook a simple meal on his own twice a week; Use the bus to get to the day program; Manage a weekly budget for groceries",
      },
      {
        code: "RM02", firstName: "Rosa", lastName: "Martinez", dateOfBirth: "1979-09-30", medicaidId: "FL-0000-2222",
        services: ["Supported Living", "Life Skills Development 1"], homeId: home1.id, rentSharePct: "33.33",
        supportCoordinatorName: "Karen Ortiz", supportCoordinatorEmail: "k.ortiz@example.com",
        repPayeeName: "Luis Martinez", repPayeeEmail: "luis.martinez@example.com",
        supportPlanStart: planStart(2, -9), supportPlanEnd: addDays(planStart(2, -9), 364),
        goals: "Take her medication on time with fewer prompts; Join one community activity each week",
      },
      {
        code: "TW03", firstName: "Terrence", lastName: "Wells", dateOfBirth: "1995-01-22", medicaidId: "FL-0000-3333",
        services: ["Residential Habilitation Intensive Behavior"], homeId: home2.id, rentSharePct: "100",
        supportCoordinatorName: "Brian Shaw", supportCoordinatorEmail: "b.shaw@example.com",
        repPayeeName: "Coastal Payee Group", repPayeeEmail: "payee.tw03@example.com",
        supportPlanStart: planStart(5, 20), supportPlanEnd: addDays(planStart(5, 20), 364),
        goals: "Use coping skills instead of aggression when upset; Keep his room clean with one prompt a day",
      },
      {
        code: "AK04", firstName: "Amira", lastName: "Khalil", dateOfBirth: "2009-06-03", medicaidId: "FL-0000-4444",
        services: ["Respite"], supportCoordinatorName: "Brian Shaw", supportCoordinatorEmail: "b.shaw@example.com",
        supportPlanStart: planStart(11, 0), supportPlanEnd: addDays(planStart(11, 0), 364),
        goals: "Practice turn-taking during play; Follow a picture schedule for the afternoon routine",
      },
      {
        code: "LP05", firstName: "Lionel", lastName: "Price", dateOfBirth: "1970-12-15", medicaidId: "FL-0000-5555",
        services: ["Supported Employment", "Personal Supports"], supportCoordinatorName: "Karen Ortiz",
        supportCoordinatorEmail: "k.ortiz@example.com", supportPlanStart: planStart(1, 4),
        supportPlanEnd: addDays(planStart(1, 4), 364),
        goals: "Keep his part-time job at the grocery store; Arrive on time for every shift",
      },
    ])
    .returning();
  const [jd, rm, tw, ak, lp] = clients;

  // ---------- Service Authorizations ----------
  await db.insert(schema.serviceAuthorizations).values([
    { clientId: jd.id, service: "Supported Living", startDate: addMonths(T, -8), endDate: d(120), units: 960, rate: "6.21" },
    { clientId: jd.id, service: "Personal Supports", startDate: addMonths(T, -8), endDate: d(22), units: 1200, rate: "5.48" },
    { clientId: rm.id, service: "Supported Living", startDate: addMonths(T, -2), endDate: d(300), units: 900, rate: "6.21" },
    { clientId: rm.id, service: "Life Skills Development 1", startDate: addMonths(T, -2), endDate: d(300), units: 400, rate: "4.12" },
    { clientId: tw.id, service: "Residential Habilitation Intensive Behavior", startDate: addMonths(T, -5), endDate: d(200), units: 365, rate: "211.00" },
    { clientId: ak.id, service: "Respite", startDate: addMonths(T, -11), endDate: d(35), units: 600, rate: "4.57" },
    { clientId: lp.id, service: "Supported Employment", startDate: addMonths(T, -1), endDate: d(330), units: 300, rate: "7.10" },
    { clientId: lp.id, service: "Personal Supports", startDate: addMonths(T, -1), endDate: d(330), units: 500, rate: "5.48" },
  ]);

  // ---------- Documents: a realistic spread across the expiry ladder ----------
  const doc = (typeCode: string, who: { clientId?: string; staffId?: string }, expiryDays: number | null, issueDaysAgo?: number, file?: string) => ({
    typeId: type(typeCode),
    ...who,
    title: types.find((t) => t.code === typeCode)!.name,
    expiryDate: expiryDays === null ? null : d(expiryDays),
    issueDate: issueDaysAgo !== undefined ? d(-issueDaysAgo) : null,
    fileName: file ?? null,
    oneDriveUrl: "https://example.sharepoint.com/sites/kindestcare/Shared%20Documents/sample.pdf",
    verifiedById: owner.id,
    verifiedAt: new Date(),
  });
  await db.insert(schema.documents).values([
    // Tanya: licence expiring soon, everything else fine
    doc("DL", { staffId: tanya.id }, 33),
    doc("AUTO", { staffId: tanya.id }, 160),
    doc("MAV", { staffId: tanya.id }, null, 200),
    doc("CPR", { staffId: tanya.id }, 410),
    doc("HIPAA", { staffId: tanya.id }, null, 100),
    doc("L2", { staffId: tanya.id }, null, 1350),
    // Marcus: car insurance urgent
    doc("DL", { staffId: marcus.id }, 900),
    doc("AUTO", { staffId: marcus.id }, 9),
    doc("MAV", { staffId: marcus.id }, null, 300),
    doc("CPR", { staffId: marcus.id }, 220),
    doc("HIPAA", { staffId: marcus.id }, null, 380),
    // Denise: medication validation expired, so she's not cleared
    doc("DL", { staffId: denise.id }, 700),
    doc("AUTO", { staffId: denise.id }, 95),
    doc("MAV", { staffId: denise.id }, -6),
    doc("CPR", { staffId: denise.id }, 30),
    doc("ZT", { staffId: denise.id }, null, 500),
    // Jerome and Alicia: all good
    doc("DL", { staffId: jerome.id }, 1200),
    doc("AUTO", { staffId: jerome.id }, 250),
    doc("CPR", { staffId: jerome.id }, 600),
    doc("DL", { staffId: alicia.id }, 500),
    doc("AUTO", { staffId: alicia.id }, 61),
    doc("MAV", { staffId: alicia.id }, null, 40),
    // Clients
    doc("MED", { clientId: jd.id }, 38, undefined, "JD01_MED_11-13-2025.pdf"),
    doc("CONSENT", { clientId: jd.id }, 260, undefined, "JD01_CONSENT_08-01-2026.pdf"),
    doc("SP", { clientId: jd.id }, 130),
    doc("MCARD", { clientId: jd.id }, null),
    doc("MED", { clientId: rm.id }, 300),
    doc("HOUSING", { clientId: rm.id }, 12),
    doc("CONSENT", { clientId: rm.id }, -3),
    doc("BASP", { clientId: tw.id }, 75),
    doc("IP", { clientId: tw.id }, 170),
    doc("MED", { clientId: tw.id }, 150),
    doc("MED", { clientId: ak.id }, 20),
    doc("SP", { clientId: lp.id }, 330),
  ]);

  // ---------- Service logs for last week (some with problems for the review to catch) ----------
  const lastWeek = addDays(weekStart(T), -7);
  const day = (n: number) => addDays(lastWeek, n);
  await db.insert(schema.serviceLogs).values([
    { staffId: tanya.id, clientId: jd.id, serviceDate: day(0), service: "Supported Living", timeIn: "09:00", timeOut: "13:00", notes: "Helped James plan and cook a simple pasta meal. He measured the ingredients himself and followed the picture recipe. Worked on his goal to cook on his own; he needed two prompts." },
    { staffId: tanya.id, clientId: jd.id, serviceDate: day(1), service: "Supported Living", timeIn: "09:00", timeOut: "13:00", notes: "Rode the bus with James to the day program and back. He paid his own fare and recognized his stop. Bus goal progressing well." },
    { staffId: tanya.id, clientId: jd.id, serviceDate: day(2), service: "Personal Supports", timeIn: "14:00", timeOut: "18:00", notes: "Went grocery shopping with his weekly budget of $60. James kept a running total on his phone and stayed under budget." },
    { staffId: tanya.id, clientId: rm.id, serviceDate: day(2), service: "Supported Living", timeIn: "17:00", timeOut: "19:00", notes: "Same as yesterday." },
    { staffId: marcus.id, clientId: tw.id, serviceDate: day(0), service: "Residential Habilitation Intensive Behavior", timeIn: "07:00", timeOut: "15:00", notes: "Terrence got upset at breakfast when his cereal ran out. Prompted him to use his breathing coping skill and he calmed down within five minutes without aggression. Cleaned his room with one prompt." },
    { staffId: marcus.id, clientId: tw.id, serviceDate: day(1), service: "Residential Habilitation Intensive Behavior", timeIn: "07:00", timeOut: "15:00", notes: "Good day." },
    { staffId: denise.id, clientId: ak.id, serviceDate: day(3), service: "Respite", timeIn: "15:00", timeOut: "19:00", notes: "Played a board game with Amira and practiced turn-taking. She waited for her turn with one reminder. Followed her picture schedule for snack, homework and bath." },
    { staffId: denise.id, clientId: lp.id, serviceDate: day(4), service: "Supported Employment", timeIn: "10:00", timeOut: "09:00", notes: "Job coaching at the grocery store. Lionel arrived on time and stocked the cereal aisle with minimal support. Talked with his supervisor about next week's shifts." },
    { staffId: jerome.id, clientId: rm.id, serviceDate: day(3), service: "Personal Supports", timeIn: "10:00", timeOut: "12:00", notes: "Took Rosa to the community center art class. She joined in with the group and talked with two other members. Reminded her about her noon medication and she took it on time." },
  ]);

  // ---------- Rent: this month for both homes, with bills ----------
  const month = monthStart(T);
  const periods = await db
    .insert(schema.rentPeriods)
    .values([
      { homeId: home1.id, month, rentAmount: home1.monthlyRent },
      { homeId: home2.id, month, rentAmount: home2.monthlyRent },
    ])
    .returning();
  await db.insert(schema.utilityBills).values([
    { rentPeriodId: periods[0].id, kind: "ELECTRIC", provider: "Duke Energy", amount: "186.42", receivedVia: "email", fileUrl: "https://example.sharepoint.com/bills/duke-22nd.pdf" },
    { rentPeriodId: periods[0].id, kind: "WATER", provider: "City of St. Petersburg Utilities", amount: "94.10", receivedVia: "manual", fileUrl: "https://example.sharepoint.com/bills/water-22nd.pdf" },
    { rentPeriodId: periods[1].id, kind: "ELECTRIC", provider: "Duke Energy", amount: "121.88", receivedVia: "email", fileUrl: "https://example.sharepoint.com/bills/duke-gulf.pdf" },
  ]);
  await computeSplit(periods[0].id);

  // ---------- Incidents ----------
  await createIncident({
    clientId: tw.id,
    staffId: marcus.id,
    reportedBy: "Marcus Hill",
    occurredAt: new Date(Date.now() - 2 * 3600_000),
    description: "Terrence slipped on the wet bathroom floor after his shower and fell. He has a small bruise on his left elbow. No other injury. Iced the elbow and he says it doesn't hurt much now.",
    actionsTaken: "Checked him for injuries, applied ice, dried the floor and put down a non-slip mat. Told the house manager.",
    category: "Fall without serious injury",
    severity: "REPORTABLE",
    location: "Bathroom at the Gulf Blvd Apartment",
  });

  // ---------- Office queues ----------
  await db.insert(schema.iconnectEntries).values([
    { title: "Upload JD01 service logs for last month", clientId: jd.id, assigneeId: entry.id, dueDate: d(3) },
    { title: "Enter RM02 quarterly summary in iConnect", clientId: rm.id, assigneeId: entry.id, dueDate: d(5) },
    { title: "Upload TW03 BASP supervision notes", clientId: tw.id, dueDate: d(7) },
  ]);
  await db.insert(schema.tasks).values([
    { title: "Call Duke Energy about the estimated bill", tag: "Homes", assigneeId: officeMgr.id, dueDate: d(2), priority: "NORMAL" },
    { title: "Schedule Denise's medication validation renewal", tag: "Staff", assigneeId: owner.id, dueDate: d(1), priority: "URGENT", link: `/staff/${denise.id}` },
    { title: "Order a non-slip mat for the 22nd Ave bathroom", tag: "Homes", status: "IN_PROGRESS", assigneeId: officeMgr.id },
    { title: "Review new hire packet for Jerome", tag: "Staff", status: "DONE", completedAt: new Date(), assigneeId: owner.id },
  ]);

  // ---------- Chat ----------
  const channels = await db
    .insert(schema.chatChannels)
    .values([
      { name: "general", topic: "Everyone at Kindest Care" },
      { name: "incidents", topic: "Incident follow-ups (office only)", isPrivate: true },
      { name: "22nd-ave-home", topic: "Everything about the 22nd Ave home" },
    ])
    .returning();
  const office = users.filter((u) => !["STAFF", "DATA_ENTRY"].includes(u.role));
  await db.insert(schema.channelMembers).values([
    ...users.map((u) => ({ channelId: channels[0].id, userId: u.id })),
    ...office.map((u) => ({ channelId: channels[1].id, userId: u.id })),
  ]);
  await db.insert(schema.chatMessages).values([
    { channelId: channels[0].id, authorId: owner.id, body: "Welcome to the new portal, everyone. Service logs, incident reports and your documents all live here now." },
    { channelId: channels[0].id, authorId: users[5].id, body: "Thank you! Where do I upload my new license?" },
    { channelId: channels[0].id, authorId: officeMgr.id, body: "Tanya, go to My work and press Upload a document. It reads the dates for you." },
    { channelId: channels[2].id, authorId: officeMgr.id, body: "Water bill for this month is in. I added it to the rent page." },
  ]);

  // Run the jobs once so statuses, reminders, forms and the weekly review are all filled in.
  await runJob("daily");
  await runJob("monthly");
  await runJob("weeklyReview");
  // Demo emails should not sit in the "send" queue forever; mark reminders as sent.
  await db.execute(sql`UPDATE email_outbox SET status = 'SENT', sent_at = now() WHERE status = 'APPROVED'`);

  console.log("\nExample data is in. Sign in with any of these (password for all: " + DEMO_PASSWORD + "):");
  for (const u of users) console.log(`  ${u.role.padEnd(15)} ${u.email}`);
}

main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
