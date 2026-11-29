// Who can do what. One place to read and change it.
import type { Role } from "../db/schema.js";

export const CAPABILITIES = [
  "dashboard",
  "clients.read", "clients.write",
  "staff.read", "staff.write",
  "documents.read", "documents.write",
  "authorizations.read", "authorizations.write",
  "forms.read", "forms.write",
  "incidents.read", "incidents.write", "incidents.report",
  "rent.read", "rent.write",
  "logs.submit", "logs.review",
  "emails.approve",
  "iconnect.work",
  "qa.read", "qa.write",
  "tasks.all",
  "users.manage",
  "settings.manage",
  "audit.read",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const ALL = [...CAPABILITIES];

export const ROLE_CAPS: Record<Role, readonly Capability[]> = {
  ADMIN: ALL,
  OFFICE_MANAGER: [
    "dashboard", "clients.read", "clients.write", "staff.read", "staff.write", "documents.read", "documents.write",
    "authorizations.read", "forms.read", "forms.write", "incidents.read", "incidents.write", "incidents.report",
    "rent.read", "rent.write", "logs.submit", "logs.review", "iconnect.work", "qa.read", "tasks.all",
  ],
  COMPLIANCE: [
    "dashboard", "clients.read", "staff.read", "documents.read", "documents.write", "authorizations.read",
    "forms.read", "forms.write", "incidents.read", "incidents.write", "incidents.report", "logs.review",
    "qa.read", "qa.write", "tasks.all", "audit.read",
  ],
  BILLING: [
    "dashboard", "clients.read", "authorizations.read", "authorizations.write", "rent.read", "rent.write",
    "logs.review", "iconnect.work", "tasks.all",
  ],
  SCHEDULER: ["dashboard", "clients.read", "staff.read", "documents.read", "authorizations.read", "tasks.all"],
  // Direct care staff only ever see their own records; routes enforce that on top of these.
  STAFF: ["logs.submit", "incidents.report"],
  DATA_ENTRY: ["iconnect.work"],
};

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Administrator",
  OFFICE_MANAGER: "Office Manager",
  COMPLIANCE: "Compliance / QA",
  BILLING: "Billing",
  SCHEDULER: "Scheduler",
  STAFF: "Direct care staff",
  DATA_ENTRY: "iConnect data entry",
};

export function can(role: Role, cap: Capability): boolean {
  return ROLE_CAPS[role].includes(cap);
}

/** Roles that get compliance escalations (urgent documents, incidents). */
export const ESCALATION_ROLES: Role[] = ["ADMIN", "COMPLIANCE"];
