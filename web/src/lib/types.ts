export type Role = "ADMIN" | "OFFICE_MANAGER" | "COMPLIANCE" | "BILLING" | "SCHEDULER" | "STAFF" | "DATA_ENTRY";
export type DocStatus = "VALID" | "EXPIRING" | "URGENT" | "EXPIRED" | "RENEWED" | "NO_EXPIRY";

export type Me = {
  user: { id: string; email: string; name: string; role: Role; roleLabel: string; staffId: string | null; mfaEnabled: boolean };
  capabilities: string[];
  unread: number;
  agency: string;
  timezone: string;
  demo: boolean;
  requireMfa: boolean;
};

export type DocType = { id: string; code: string; name: string; appliesTo: "CLIENT" | "STAFF"; validityMonths: number | null; reminderDays: number; urgentDays: number; blocksWork: boolean; requiredWithinDays?: number | null; rule?: string | null; active: boolean };
export type Doc = {
  id: string; typeId: string; type: DocType; clientId: string | null; staffId: string | null; title: string;
  fileName: string | null; oneDriveUrl: string | null; issueDate: string | null; expiryDate: string | null;
  status: DocStatus; daysLeft: number | null; effectiveExpiry: string | null; readByAi: boolean; verifiedAt: string | null;
  client?: { id: string; code: string } | null; staff?: { id: string; firstName: string; lastName: string } | null; notes: string | null;
  checkStatus?: "passed" | "needs_review" | null; checks?: Check[] | null; readMethod?: string | null; source?: string | null;
};
export type Check = { key: string; label: string; status: "ok" | "warn" | "fail"; detail?: string | null };
export type CheckResult = { checks: Check[]; status: "passed" | "needs_review"; failed: number; warnings: number };
export type Home = { id: string; name: string; address: string; landlordName: string | null; landlordEmail: string | null; rentPortalUrl: string | null; monthlyRent: string; agencySharePct: string; active: boolean; utilityAccounts: { kind: string; provider: string; account?: string; billsByEmail: boolean; requestEmail?: string }[]; clients?: Client[] };
export type Authorization = { id: string; clientId: string; service: string; startDate: string; endDate: string; units: number | null; rate: string | null; iconnectStatus: string; rateCategory?: string | null; notes: string | null };
export type Client = {
  id: string; code: string; firstName: string; lastName: string; dateOfBirth: string | null; medicaidId: string | null; services: string[];
  homeId: string | null; home?: Home | null; supportCoordinatorName: string | null; supportCoordinatorEmail: string | null;
  repPayeeName: string | null; repPayeeEmail: string | null; supportPlanStart: string | null; supportPlanEnd: string | null;
  rentSharePct: string; goals: string | null; active: boolean; notes: string | null; docsNeedingAttention?: number;
};
export type Staff = {
  id: string; firstName: string; lastName: string; title: string; email: string | null; phone: string | null; hireDate: string | null;
  level2ScreenedOn: string | null; active: boolean; cleared: boolean; notes: string | null; docsNeedingAttention?: number; openCorrections?: number;
  user?: { id: string; email: string; role: Role; lastLoginAt?: string | null } | null;
};
export type Incident = {
  id: string; clientId: string | null; staffId: string | null; reportedBy: string; occurredAt: string; receivedAt: string;
  severity: "CRITICAL" | "REPORTABLE"; category: string; location: string | null; description: string; actionsTaken: string | null;
  draft: string | null; status: "NEW" | "DRAFTED" | "IN_REVIEW" | "SENT_TO_APD" | "FOLLOW_UP" | "CLOSED";
  oralDeadline: string | null; writtenDeadline: string; sentToApdAt: string | null; hotlineCalled: boolean; hotlineRef: string | null; wscNotifiedAt?: string | null;
  followUps: { at: string; by: string; note: string }[];
  client?: Partial<Client> | null; staff?: Partial<Staff> | null;
};
export type Form = {
  id: string; clientId: string; kind: string; title: string; dueDate: string; status: "TODO" | "DRAFTED" | "IN_REVIEW" | "SIGNED";
  ownerUpdate: string | null; draft: string | null; finalUrl: string | null; signedAt: string | null;
  client?: Partial<Client>; assignee?: { id: string; name: string } | null;
};
export type Task = {
  id: string; title: string; description: string | null; status: "TODO" | "IN_PROGRESS" | "DONE"; priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  dueDate: string | null; assigneeId: string | null; assignee?: { id: string; name: string } | null; tag: string | null; link: string | null; position: number; completedAt: string | null;
};
export type Email = { id: string; to: string; cc: string | null; subject: string; body: string; attachments: { name: string; url: string }[]; status: string; purpose: string; createdAt: string; sentAt: string | null; error: string | null };
export type ServiceLog = { id: string; staffId: string; clientId: string; serviceDate: string; service: string; timeIn: string; timeOut: string; inPerson: boolean; evv?: string | null; evvReason?: string | null; notes: string; followUp: string | null; client?: { id?: string; code: string }; staff?: { id: string; firstName: string; lastName: string }; corrections?: Correction[] };
export type Correction = { id: string; logReviewId: string | null; serviceLogId: string | null; staffId: string; issue: string; status: "OPEN" | "RESUBMITTED" | "RESOLVED"; staffReply: string | null; createdAt: string; serviceLog?: ServiceLog | null };
export type Person = { id: string; name: string; role: Role };
export const TASK_TAGS = ["Clients", "Staff", "Homes", "Incidents", "Compliance", "Admin"] as const;
export const SERVICES = [
  "Supported Living", "Personal Supports", "Respite", "Supported Employment", "Life Skills Development 1",
  "Residential Habilitation Intensive Behavior",
];
