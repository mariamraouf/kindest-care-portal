// Kindest Care Portal data model.
// Everything a person or the system acts on is a record here, with a status and an owner.
// Date-only fields (expiry dates, due dates, birthdays) are stored as 'YYYY-MM-DD' strings
// so they never shift with time zones.

import {
  pgTable, pgEnum, text, boolean, integer, timestamp, date, numeric, jsonb, real,
  uniqueIndex, index, primaryKey,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { randomUUID } from "node:crypto";

const id = () => text("id").primaryKey().$defaultFn(() => randomUUID());
const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date());
const ts = (name: string) => timestamp(name, { withTimezone: true });
const day = (name: string) => date(name, { mode: "string" });
const money = (name: string) => numeric(name, { precision: 10, scale: 2 });
const pct = (name: string) => numeric(name, { precision: 5, scale: 2 });

export const roleEnum = pgEnum("role", [
  "ADMIN", "OFFICE_MANAGER", "COMPLIANCE", "BILLING", "SCHEDULER", "STAFF", "DATA_ENTRY",
]);
export const personKindEnum = pgEnum("person_kind", ["CLIENT", "STAFF"]);
export const docStatusEnum = pgEnum("doc_status", ["VALID", "EXPIRING", "URGENT", "EXPIRED", "RENEWED", "NO_EXPIRY"]);
export const formKindEnum = pgEnum("form_kind", [
  "QUARTERLY_SUMMARY", "IMPLEMENTATION_PLAN", "ANNUAL_MEDICAL", "HOUSING_SURVEY", "PERSON_CENTERED", "OTHER",
]);
export const formStatusEnum = pgEnum("form_status", ["TODO", "DRAFTED", "IN_REVIEW", "SIGNED"]);
export const severityEnum = pgEnum("incident_severity", ["CRITICAL", "REPORTABLE"]);
export const incidentStatusEnum = pgEnum("incident_status", [
  "NEW", "DRAFTED", "IN_REVIEW", "SENT_TO_APD", "FOLLOW_UP", "CLOSED",
]);
export const taskStatusEnum = pgEnum("task_status", ["TODO", "IN_PROGRESS", "DONE"]);
export const priorityEnum = pgEnum("priority", ["LOW", "NORMAL", "HIGH", "URGENT"]);
export const reviewStatusEnum = pgEnum("review_status", ["PENDING", "CLEAN", "CORRECTIONS", "RESOLVED"]);
export const correctionStatusEnum = pgEnum("correction_status", ["OPEN", "RESUBMITTED", "RESOLVED"]);
export const emailStatusEnum = pgEnum("email_status", [
  "DRAFT", "AWAITING_APPROVAL", "APPROVED", "SENT", "FAILED", "CANCELLED",
]);
export const entryStatusEnum = pgEnum("entry_status", ["TODO", "ENTERED", "VERIFIED"]);
export const qaKindEnum = pgEnum("qa_kind", ["MONTHLY_SAMPLE", "QUARTERLY_FILE_REVIEW", "SOP_REVIEW"]);
export const utilityKindEnum = pgEnum("utility_kind", ["ELECTRIC", "WATER", "GAS", "INTERNET", "TRASH", "OTHER"]);

export type Role = (typeof roleEnum.enumValues)[number];
export type DocStatus = (typeof docStatusEnum.enumValues)[number];

// ---------- People ----------

export const staff = pgTable("staff", {
  id: id(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  title: text("title").notNull().default("Direct Care Provider"),
  email: text("email"),
  phone: text("phone"),
  hireDate: day("hire_date"),
  level2ScreenedOn: day("level2_screened_on"),
  active: boolean("active").notNull().default(true),
  // Cleared to work = no expired document of a type that blocks work. Kept up to date by the daily job.
  cleared: boolean("cleared").notNull().default(true),
  notes: text("notes"),
  createdAt: created(),
  updatedAt: updated(),
});

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: roleEnum("role").notNull(),
  passwordHash: text("password_hash").notNull(),
  mfaSecret: text("mfa_secret"),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  active: boolean("active").notNull().default(true),
  staffId: text("staff_id").unique().references(() => staff.id),
  failedLogins: integer("failed_logins").notNull().default(0),
  emailNotifications: boolean("email_notifications").notNull().default(true),
  lockedUntil: ts("locked_until"),
  lastLoginAt: ts("last_login_at"),
  createdAt: created(),
  updatedAt: updated(),
});

export const homes = pgTable("homes", {
  id: id(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  landlordName: text("landlord_name"),
  landlordEmail: text("landlord_email"),
  rentPortalUrl: text("rent_portal_url"),
  monthlyRent: money("monthly_rent").notNull(),
  // [{ kind: "WATER", provider: "City of St. Petersburg", account: "1234", billsByEmail: false, requestEmail?: "..." }]
  utilityAccounts: jsonb("utility_accounts").$type<UtilityAccount[]>().notNull().default([]),
  // Share of rent and utilities the agency carries itself (e.g. for a live-in aide), as a percentage.
  agencySharePct: pct("agency_share_pct").notNull().default("0"),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
  updatedAt: updated(),
});

export type UtilityAccount = {
  kind: (typeof utilityKindEnum.enumValues)[number];
  provider: string;
  account?: string;
  billsByEmail: boolean;
  requestEmail?: string;
};

export const clients = pgTable("clients", {
  id: id(),
  code: text("code").notNull().unique(), // initials + number, used instead of full name in lists and file names
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  dateOfBirth: day("date_of_birth"),
  medicaidId: text("medicaid_id"),
  services: text("services").array().notNull().default([]),
  homeId: text("home_id").references(() => homes.id),
  supportCoordinatorName: text("support_coordinator_name"),
  supportCoordinatorEmail: text("support_coordinator_email"),
  repPayeeName: text("rep_payee_name"),
  repPayeeEmail: text("rep_payee_email"),
  supportPlanStart: day("support_plan_start"),
  supportPlanEnd: day("support_plan_end"),
  rentSharePct: pct("rent_share_pct").notNull().default("0"),
  goals: text("goals"),
  active: boolean("active").notNull().default(true),
  notes: text("notes"),
  createdAt: created(),
  updatedAt: updated(),
});

// ---------- Documents and compliance ----------

export const documentTypes = pgTable("document_types", {
  id: id(),
  code: text("code").notNull().unique(), // used in file names, e.g. DL, QS, MVC
  name: text("name").notNull(),
  appliesTo: personKindEnum("applies_to").notNull(),
  // How long a new copy is usually valid. Used when a document has an issue date but no expiry date.
  validityMonths: integer("validity_months"),
  reminderDays: integer("reminder_days").notNull().default(40),
  urgentDays: integer("urgent_days").notNull().default(14),
  // When true, an expired copy marks the staff member as not cleared to work.
  blocksWork: boolean("blocks_work").notNull().default(false),
  // Staff only: must be on file within this many days of the hire date (0 = before starting). Empty = only when it applies.
  requiredWithinDays: integer("required_within_days"),
  // Shown on the document type so the office knows the rule, e.g. "Classroom only. Online-only cards don't count."
  rule: text("rule"),
  active: boolean("active").notNull().default(true),
});

export const documents = pgTable("documents", {
  id: id(),
  typeId: text("type_id").notNull().references(() => documentTypes.id),
  clientId: text("client_id").references(() => clients.id),
  staffId: text("staff_id").references(() => staff.id),
  title: text("title").notNull(),
  fileName: text("file_name"),
  oneDriveUrl: text("onedrive_url"),
  issueDate: day("issue_date"),
  expiryDate: day("expiry_date"),
  status: docStatusEnum("status").notNull().default("NO_EXPIRY"),
  renewedById: text("renewed_by_id"),
  readByAi: boolean("read_by_ai").notNull().default(false),
  aiConfidence: real("ai_confidence"),
  verifiedById: text("verified_by_id").references(() => users.id),
  verifiedAt: ts("verified_at"),
  lastReminderAt: ts("last_reminder_at"),
  reminderCount: integer("reminder_count").notNull().default(0),
  // Result of the accuracy check when the document was added: "passed" or "needs_review".
  checkStatus: text("check_status"),
  checks: jsonb("checks").$type<{ key: string; label: string; status: "ok" | "warn" | "fail"; detail: string }[]>().notNull().default([]),
  readMethod: text("read_method"), // text | ocr | none | manual
  source: text("source").notNull().default("portal"), // portal | onedrive_inbox | staff
  notes: text("notes"),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("documents_expiry_idx").on(t.expiryDate), index("documents_status_idx").on(t.status)]);

export const serviceAuthorizations = pgTable("service_authorizations", {
  id: id(),
  clientId: text("client_id").notNull().references(() => clients.id),
  service: text("service").notNull(),
  startDate: day("start_date").notNull(),
  endDate: day("end_date").notNull(),
  units: integer("units"),
  rate: money("rate"),
  iconnectStatus: text("iconnect_status").notNull().default("Approved"),
  // Agency or solo, geographic or non-geographic, Monroe County. Checked against the SA in iConnect.
  rateCategory: text("rate_category"),
  remindedAt: ts("reminded_at"),
  notes: text("notes"),
  createdAt: created(),
  updatedAt: updated(),
});

export const formTasks = pgTable("form_tasks", {
  id: id(),
  clientId: text("client_id").notNull().references(() => clients.id),
  kind: formKindEnum("kind").notNull(),
  title: text("title").notNull(),
  dueDate: day("due_date").notNull(),
  status: formStatusEnum("status").notNull().default("TODO"),
  ownerUpdate: text("owner_update"), // the quick update typed or dictated by the owner
  draft: text("draft"), // the drafted form text
  finalUrl: text("final_url"), // signed copy in OneDrive
  assigneeId: text("assignee_id").references(() => users.id),
  signedAt: ts("signed_at"),
  createdAt: created(),
  updatedAt: updated(),
});

export type FollowUp = { at: string; by: string; note: string };

export const incidents = pgTable("incidents", {
  id: id(),
  clientId: text("client_id").references(() => clients.id),
  staffId: text("staff_id").references(() => staff.id),
  reportedBy: text("reported_by").notNull(),
  occurredAt: ts("occurred_at").notNull(),
  receivedAt: ts("received_at").notNull().defaultNow(),
  severity: severityEnum("severity").notNull(),
  category: text("category").notNull(),
  location: text("location"),
  description: text("description").notNull(),
  actionsTaken: text("actions_taken"),
  draft: text("draft"), // completed APD incident form text
  status: incidentStatusEnum("status").notNull().default("NEW"),
  oralDeadline: ts("oral_deadline"), // critical only: oral report to APD
  writtenDeadline: ts("written_deadline").notNull(),
  sentToApdAt: ts("sent_to_apd_at"),
  hotlineCalled: boolean("hotline_called").notNull().default(false),
  hotlineRef: text("hotline_ref"),
  wscNotifiedAt: ts("wsc_notified_at"),
  followUps: jsonb("follow_ups").$type<FollowUp[]>().notNull().default([]),
  createdAt: created(),
  updatedAt: updated(),
});

// ---------- Rent and utilities ----------

export const rentPeriods = pgTable("rent_periods", {
  id: id(),
  homeId: text("home_id").notNull().references(() => homes.id),
  month: day("month").notNull(), // first day of the month
  rentAmount: money("rent_amount").notNull(),
  rentPaidAt: ts("rent_paid_at"),
  rentPaidRef: text("rent_paid_ref"),
  splitDoneAt: ts("split_done_at"),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("rent_period_home_month").on(t.homeId, t.month)]);

export const utilityBills = pgTable("utility_bills", {
  id: id(),
  rentPeriodId: text("rent_period_id").notNull().references(() => rentPeriods.id, { onDelete: "cascade" }),
  kind: utilityKindEnum("kind").notNull(),
  provider: text("provider"),
  amount: money("amount").notNull(),
  fileUrl: text("file_url"),
  receivedVia: text("received_via").notNull().default("manual"), // manual | email | portal
  createdAt: created(),
});

export const emailOutbox = pgTable("email_outbox", {
  id: id(),
  to: text("to_address").notNull(),
  cc: text("cc"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  attachments: jsonb("attachments").$type<{ name: string; url: string }[]>().notNull().default([]),
  status: emailStatusEnum("status").notNull().default("DRAFT"),
  needsApproval: boolean("needs_approval").notNull().default(true),
  purpose: text("purpose").notNull(), // payee_reimbursement | staff_reminder | correction_request | ...
  relatedType: text("related_type"),
  relatedId: text("related_id"),
  approvedById: text("approved_by_id").references(() => users.id),
  approvedAt: ts("approved_at"),
  sentAt: ts("sent_at"),
  error: text("error"),
  createdAt: created(),
  updatedAt: updated(),
});

export const rentShares = pgTable("rent_shares", {
  id: id(),
  rentPeriodId: text("rent_period_id").notNull().references(() => rentPeriods.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull().references(() => clients.id),
  sharePct: pct("share_pct").notNull(),
  rentPart: money("rent_part").notNull(),
  utilitiesPart: money("utilities_part").notNull(),
  amount: money("amount").notNull(),
  emailId: text("email_id").references(() => emailOutbox.id),
  reimbursedAmount: money("reimbursed_amount"),
  reimbursedAt: ts("reimbursed_at"),
  lastFollowUpAt: ts("last_follow_up_at"),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("rent_share_period_client").on(t.rentPeriodId, t.clientId)]);

// ---------- Service logs and weekly review ----------

export const serviceLogs = pgTable("service_logs", {
  id: id(),
  staffId: text("staff_id").notNull().references(() => staff.id),
  clientId: text("client_id").notNull().references(() => clients.id),
  serviceDate: day("service_date").notNull(),
  service: text("service").notNull(),
  timeIn: text("time_in").notNull(), // "08:00"
  timeOut: text("time_out").notNull(), // "16:00"
  inPerson: boolean("in_person").notNull().default(true),
  // Personal Supports and Respite: how the visit was verified in iConnect EVV. gps | manual | exempt
  evv: text("evv"),
  evvReason: text("evv_reason"),
  notes: text("notes").notNull(),
  followUp: text("follow_up"),
  source: text("source").notNull().default("portal"), // portal | import
  submittedAt: ts("submitted_at").notNull().defaultNow(),
}, (t) => [index("service_logs_staff_date").on(t.staffId, t.serviceDate)]);

export const logReviews = pgTable("log_reviews", {
  id: id(),
  staffId: text("staff_id").notNull().references(() => staff.id),
  weekStart: day("week_start").notNull(), // Monday
  status: reviewStatusEnum("status").notNull().default("PENDING"),
  logCount: integer("log_count").notNull().default(0),
  summary: text("summary"),
  reviewedAt: ts("reviewed_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("log_review_staff_week").on(t.staffId, t.weekStart)]);

export const corrections = pgTable("correction_requests", {
  id: id(),
  logReviewId: text("log_review_id").references(() => logReviews.id, { onDelete: "cascade" }),
  serviceLogId: text("service_log_id").references(() => serviceLogs.id),
  staffId: text("staff_id").notNull().references(() => staff.id),
  issue: text("issue").notNull(),
  status: correctionStatusEnum("status").notNull().default("OPEN"),
  staffReply: text("staff_reply"),
  createdAt: created(),
  resolvedAt: ts("resolved_at"),
});

// ---------- Work: tasks, chat, queues ----------

export const TASK_TAGS = ["Clients", "Staff", "Homes", "Incidents", "Compliance", "Admin"] as const;

export const tasks = pgTable("tasks", {
  id: id(),
  title: text("title").notNull(),
  description: text("description"),
  status: taskStatusEnum("status").notNull().default("TODO"),
  priority: priorityEnum("priority").notNull().default("NORMAL"),
  dueDate: day("due_date"),
  assigneeId: text("assignee_id").references(() => users.id),
  createdById: text("created_by_id").references(() => users.id),
  tag: text("tag"),
  link: text("link"), // where in the portal this task points
  sourceKey: text("source_key").unique(), // set when the system created it, so it is never created twice
  position: integer("position").notNull().default(0),
  completedAt: ts("completed_at"),
  createdAt: created(),
  updatedAt: updated(),
});

export const chatChannels = pgTable("chat_channels", {
  id: id(),
  name: text("name").notNull().unique(),
  topic: text("topic"),
  isPrivate: boolean("is_private").notNull().default(false),
  createdAt: created(),
});

export const channelMembers = pgTable("channel_members", {
  channelId: text("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  lastReadAt: ts("last_read_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.channelId, t.userId] })]);

export const chatMessages = pgTable("chat_messages", {
  id: id(),
  channelId: text("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
  authorId: text("author_id").notNull().references(() => users.id),
  body: text("body").notNull(),
  createdAt: created(),
}, (t) => [index("chat_messages_channel_time").on(t.channelId, t.createdAt)]);

export const inboundEmails = pgTable("inbound_emails", {
  id: id(),
  mailbox: text("mailbox").notNull(), // incidents | bills
  fromAddress: text("from_address").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  receivedAt: ts("received_at").notNull().defaultNow(),
  processedAt: ts("processed_at"),
  resultType: text("result_type"),
  resultId: text("result_id"),
  error: text("error"),
});

export const iconnectEntries = pgTable("iconnect_entries", {
  id: id(),
  title: text("title").notNull(),
  details: text("details"),
  clientId: text("client_id").references(() => clients.id),
  status: entryStatusEnum("status").notNull().default("TODO"),
  assigneeId: text("assignee_id").references(() => users.id),
  dueDate: day("due_date"),
  enteredAt: ts("entered_at"),
  createdAt: created(),
  updatedAt: updated(),
});

export const qaReviews = pgTable("qa_reviews", {
  id: id(),
  kind: qaKindEnum("kind").notNull(),
  title: text("title").notNull(),
  dueDate: day("due_date").notNull(),
  status: taskStatusEnum("status").notNull().default("TODO"),
  findings: text("findings"),
  assigneeId: text("assignee_id").references(() => users.id),
  sourceKey: text("source_key").unique(),
  completedAt: ts("completed_at"),
  createdAt: created(),
  updatedAt: updated(),
});

export const notifications = pgTable("notifications", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  body: text("body"),
  link: text("link"),
  readAt: ts("read_at"),
  createdAt: created(),
}, (t) => [index("notifications_user_read").on(t.userId, t.readAt)]);

/** Browser and phone pop-up notifications (Web Push). One row per device a user turned them on for. */
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("user_agent"),
  createdAt: created(),
  lastUsedAt: ts("last_used_at"),
});

/** Small settings the server keeps for itself (e.g. its push notification keys). */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: updated(),
});

// Records that were removed from the portal are kept here for the 5-year Medicaid retention period.
export const archivedRecords = pgTable("archived_records", {
  id: id(),
  entity: text("entity").notNull(),
  entityId: text("entity_id").notNull(),
  data: jsonb("data").notNull(),
  removedById: text("removed_by_id"),
  removedAt: ts("removed_at").notNull().defaultNow(),
  keepUntil: day("keep_until").notNull(),
});

export const auditLogs = pgTable("audit_logs", {
  id: id(),
  userId: text("user_id").references(() => users.id),
  action: text("action").notNull(), // view | create | update | delete | login | approve | send ...
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  ip: text("ip"),
  createdAt: created(),
}, (t) => [index("audit_entity").on(t.entity, t.entityId), index("audit_time").on(t.createdAt)]);

export const jobRuns = pgTable("job_runs", {
  id: id(),
  job: text("job").notNull(),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  result: jsonb("result").$type<Record<string, unknown>>().notNull().default({}),
});

// ---------- Relations (for nested queries) ----------

export const staffRelations = relations(staff, ({ one, many }) => ({
  user: one(users, { fields: [staff.id], references: [users.staffId] }),
  documents: many(documents),
  serviceLogs: many(serviceLogs),
  corrections: many(corrections),
}));
export const usersRelations = relations(users, ({ one }) => ({
  staff: one(staff, { fields: [users.staffId], references: [staff.id] }),
}));
export const homesRelations = relations(homes, ({ many }) => ({
  clients: many(clients),
  rentPeriods: many(rentPeriods),
}));
export const clientsRelations = relations(clients, ({ one, many }) => ({
  home: one(homes, { fields: [clients.homeId], references: [homes.id] }),
  documents: many(documents),
  authorizations: many(serviceAuthorizations),
  forms: many(formTasks),
  incidents: many(incidents),
}));
export const documentTypesRelations = relations(documentTypes, ({ many }) => ({ documents: many(documents) }));
export const documentsRelations = relations(documents, ({ one }) => ({
  type: one(documentTypes, { fields: [documents.typeId], references: [documentTypes.id] }),
  client: one(clients, { fields: [documents.clientId], references: [clients.id] }),
  staff: one(staff, { fields: [documents.staffId], references: [staff.id] }),
  verifiedBy: one(users, { fields: [documents.verifiedById], references: [users.id] }),
}));
export const saRelations = relations(serviceAuthorizations, ({ one }) => ({
  client: one(clients, { fields: [serviceAuthorizations.clientId], references: [clients.id] }),
}));
export const formRelations = relations(formTasks, ({ one }) => ({
  client: one(clients, { fields: [formTasks.clientId], references: [clients.id] }),
  assignee: one(users, { fields: [formTasks.assigneeId], references: [users.id] }),
}));
export const incidentRelations = relations(incidents, ({ one }) => ({
  client: one(clients, { fields: [incidents.clientId], references: [clients.id] }),
  staff: one(staff, { fields: [incidents.staffId], references: [staff.id] }),
}));
export const rentPeriodRelations = relations(rentPeriods, ({ one, many }) => ({
  home: one(homes, { fields: [rentPeriods.homeId], references: [homes.id] }),
  bills: many(utilityBills),
  shares: many(rentShares),
}));
export const billRelations = relations(utilityBills, ({ one }) => ({
  rentPeriod: one(rentPeriods, { fields: [utilityBills.rentPeriodId], references: [rentPeriods.id] }),
}));
export const shareRelations = relations(rentShares, ({ one }) => ({
  rentPeriod: one(rentPeriods, { fields: [rentShares.rentPeriodId], references: [rentPeriods.id] }),
  client: one(clients, { fields: [rentShares.clientId], references: [clients.id] }),
  email: one(emailOutbox, { fields: [rentShares.emailId], references: [emailOutbox.id] }),
}));
export const serviceLogRelations = relations(serviceLogs, ({ one, many }) => ({
  staff: one(staff, { fields: [serviceLogs.staffId], references: [staff.id] }),
  client: one(clients, { fields: [serviceLogs.clientId], references: [clients.id] }),
  corrections: many(corrections),
}));
export const logReviewRelations = relations(logReviews, ({ one, many }) => ({
  staff: one(staff, { fields: [logReviews.staffId], references: [staff.id] }),
  corrections: many(corrections),
}));
export const correctionRelations = relations(corrections, ({ one }) => ({
  logReview: one(logReviews, { fields: [corrections.logReviewId], references: [logReviews.id] }),
  serviceLog: one(serviceLogs, { fields: [corrections.serviceLogId], references: [serviceLogs.id] }),
  staff: one(staff, { fields: [corrections.staffId], references: [staff.id] }),
}));
export const taskRelations = relations(tasks, ({ one }) => ({
  assignee: one(users, { fields: [tasks.assigneeId], references: [users.id] }),
}));
export const channelRelations = relations(chatChannels, ({ many }) => ({
  members: many(channelMembers),
  messages: many(chatMessages),
}));
export const memberRelations = relations(channelMembers, ({ one }) => ({
  channel: one(chatChannels, { fields: [channelMembers.channelId], references: [chatChannels.id] }),
  user: one(users, { fields: [channelMembers.userId], references: [users.id] }),
}));
export const messageRelations = relations(chatMessages, ({ one }) => ({
  channel: one(chatChannels, { fields: [chatMessages.channelId], references: [chatChannels.id] }),
  author: one(users, { fields: [chatMessages.authorId], references: [users.id] }),
}));
export const iconnectRelations = relations(iconnectEntries, ({ one }) => ({
  client: one(clients, { fields: [iconnectEntries.clientId], references: [clients.id] }),
  assignee: one(users, { fields: [iconnectEntries.assigneeId], references: [users.id] }),
}));
export const qaRelations = relations(qaReviews, ({ one }) => ({
  assignee: one(users, { fields: [qaReviews.assigneeId], references: [users.id] }),
}));
export const auditRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, { fields: [auditLogs.userId], references: [users.id] }),
}));
