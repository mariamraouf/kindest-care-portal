CREATE TYPE "public"."correction_status" AS ENUM('OPEN', 'RESUBMITTED', 'RESOLVED');--> statement-breakpoint
CREATE TYPE "public"."doc_status" AS ENUM('VALID', 'EXPIRING', 'URGENT', 'EXPIRED', 'RENEWED', 'NO_EXPIRY');--> statement-breakpoint
CREATE TYPE "public"."email_status" AS ENUM('DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'SENT', 'FAILED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."entry_status" AS ENUM('TODO', 'ENTERED', 'VERIFIED');--> statement-breakpoint
CREATE TYPE "public"."form_kind" AS ENUM('QUARTERLY_SUMMARY', 'IMPLEMENTATION_PLAN', 'ANNUAL_MEDICAL', 'HOUSING_SURVEY', 'PERSON_CENTERED', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."form_status" AS ENUM('TODO', 'DRAFTED', 'IN_REVIEW', 'SIGNED');--> statement-breakpoint
CREATE TYPE "public"."incident_status" AS ENUM('NEW', 'DRAFTED', 'IN_REVIEW', 'SENT_TO_APD', 'FOLLOW_UP', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."person_kind" AS ENUM('CLIENT', 'STAFF');--> statement-breakpoint
CREATE TYPE "public"."priority" AS ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT');--> statement-breakpoint
CREATE TYPE "public"."qa_kind" AS ENUM('MONTHLY_SAMPLE', 'QUARTERLY_FILE_REVIEW', 'SOP_REVIEW');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('PENDING', 'CLEAN', 'CORRECTIONS', 'RESOLVED');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('ADMIN', 'OFFICE_MANAGER', 'COMPLIANCE', 'BILLING', 'SCHEDULER', 'STAFF', 'DATA_ENTRY');--> statement-breakpoint
CREATE TYPE "public"."incident_severity" AS ENUM('CRITICAL', 'REPORTABLE');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('TODO', 'IN_PROGRESS', 'DONE');--> statement-breakpoint
CREATE TYPE "public"."utility_kind" AS ENUM('ELECTRIC', 'WATER', 'GAS', 'INTERNET', 'TRASH', 'OTHER');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_members" (
	"channel_id" text NOT NULL,
	"user_id" text NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_members_channel_id_user_id_pk" PRIMARY KEY("channel_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "chat_channels" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"topic" text,
	"is_private" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_channels_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"author_id" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"date_of_birth" date,
	"medicaid_id" text,
	"services" text[] DEFAULT '{}' NOT NULL,
	"home_id" text,
	"support_coordinator_name" text,
	"support_coordinator_email" text,
	"rep_payee_name" text,
	"rep_payee_email" text,
	"support_plan_start" date,
	"support_plan_end" date,
	"rent_share_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"goals" text,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "correction_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"log_review_id" text,
	"service_log_id" text,
	"staff_id" text NOT NULL,
	"issue" text NOT NULL,
	"status" "correction_status" DEFAULT 'OPEN' NOT NULL,
	"staff_reply" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "document_types" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"applies_to" "person_kind" NOT NULL,
	"validity_months" integer,
	"reminder_days" integer DEFAULT 40 NOT NULL,
	"urgent_days" integer DEFAULT 14 NOT NULL,
	"blocks_work" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "document_types_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" text PRIMARY KEY NOT NULL,
	"type_id" text NOT NULL,
	"client_id" text,
	"staff_id" text,
	"title" text NOT NULL,
	"file_name" text,
	"onedrive_url" text,
	"issue_date" date,
	"expiry_date" date,
	"status" "doc_status" DEFAULT 'NO_EXPIRY' NOT NULL,
	"renewed_by_id" text,
	"read_by_ai" boolean DEFAULT false NOT NULL,
	"ai_confidence" real,
	"verified_by_id" text,
	"verified_at" timestamp with time zone,
	"last_reminder_at" timestamp with time zone,
	"reminder_count" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"to_address" text NOT NULL,
	"cc" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "email_status" DEFAULT 'DRAFT' NOT NULL,
	"needs_approval" boolean DEFAULT true NOT NULL,
	"purpose" text NOT NULL,
	"related_type" text,
	"related_id" text,
	"approved_by_id" text,
	"approved_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"kind" "form_kind" NOT NULL,
	"title" text NOT NULL,
	"due_date" date NOT NULL,
	"status" "form_status" DEFAULT 'TODO' NOT NULL,
	"owner_update" text,
	"draft" text,
	"final_url" text,
	"assignee_id" text,
	"signed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "homes" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"landlord_name" text,
	"landlord_email" text,
	"rent_portal_url" text,
	"monthly_rent" numeric(10, 2) NOT NULL,
	"utility_accounts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"agency_share_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "iconnect_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"details" text,
	"client_id" text,
	"status" "entry_status" DEFAULT 'TODO' NOT NULL,
	"assignee_id" text,
	"due_date" date,
	"entered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbound_emails" (
	"id" text PRIMARY KEY NOT NULL,
	"mailbox" text NOT NULL,
	"from_address" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"result_type" text,
	"result_id" text,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text,
	"staff_id" text,
	"reported_by" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"severity" "incident_severity" NOT NULL,
	"category" text NOT NULL,
	"location" text,
	"description" text NOT NULL,
	"actions_taken" text,
	"draft" text,
	"status" "incident_status" DEFAULT 'NEW' NOT NULL,
	"oral_deadline" timestamp with time zone,
	"written_deadline" timestamp with time zone NOT NULL,
	"sent_to_apd_at" timestamp with time zone,
	"hotline_called" boolean DEFAULT false NOT NULL,
	"hotline_ref" text,
	"follow_ups" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"job" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"result" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "log_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"staff_id" text NOT NULL,
	"week_start" date NOT NULL,
	"status" "review_status" DEFAULT 'PENDING' NOT NULL,
	"log_count" integer DEFAULT 0 NOT NULL,
	"summary" text,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "qa_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" "qa_kind" NOT NULL,
	"title" text NOT NULL,
	"due_date" date NOT NULL,
	"status" "task_status" DEFAULT 'TODO' NOT NULL,
	"findings" text,
	"assignee_id" text,
	"source_key" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "qa_reviews_source_key_unique" UNIQUE("source_key")
);
--> statement-breakpoint
CREATE TABLE "rent_periods" (
	"id" text PRIMARY KEY NOT NULL,
	"home_id" text NOT NULL,
	"month" date NOT NULL,
	"rent_amount" numeric(10, 2) NOT NULL,
	"rent_paid_at" timestamp with time zone,
	"rent_paid_ref" text,
	"split_done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rent_shares" (
	"id" text PRIMARY KEY NOT NULL,
	"rent_period_id" text NOT NULL,
	"client_id" text NOT NULL,
	"share_pct" numeric(5, 2) NOT NULL,
	"rent_part" numeric(10, 2) NOT NULL,
	"utilities_part" numeric(10, 2) NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"email_id" text,
	"reimbursed_amount" numeric(10, 2),
	"reimbursed_at" timestamp with time zone,
	"last_follow_up_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_authorizations" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"service" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"units" integer,
	"rate" numeric(10, 2),
	"iconnect_status" text DEFAULT 'Approved' NOT NULL,
	"reminded_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"staff_id" text NOT NULL,
	"client_id" text NOT NULL,
	"service_date" date NOT NULL,
	"service" text NOT NULL,
	"time_in" text NOT NULL,
	"time_out" text NOT NULL,
	"in_person" boolean DEFAULT true NOT NULL,
	"notes" text NOT NULL,
	"follow_up" text,
	"source" text DEFAULT 'portal' NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff" (
	"id" text PRIMARY KEY NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"title" text DEFAULT 'Direct Care Provider' NOT NULL,
	"email" text,
	"phone" text,
	"hire_date" date,
	"level2_screened_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"cleared" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" "task_status" DEFAULT 'TODO' NOT NULL,
	"priority" "priority" DEFAULT 'NORMAL' NOT NULL,
	"due_date" date,
	"assignee_id" text,
	"created_by_id" text,
	"tag" text,
	"link" text,
	"source_key" text,
	"position" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_source_key_unique" UNIQUE("source_key")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" "role" NOT NULL,
	"password_hash" text NOT NULL,
	"mfa_secret" text,
	"mfa_enabled" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"staff_id" text,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_staff_id_unique" UNIQUE("staff_id")
);
--> statement-breakpoint
CREATE TABLE "utility_bills" (
	"id" text PRIMARY KEY NOT NULL,
	"rent_period_id" text NOT NULL,
	"kind" "utility_kind" NOT NULL,
	"provider" text,
	"amount" numeric(10, 2) NOT NULL,
	"file_url" text,
	"received_via" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_members" ADD CONSTRAINT "channel_members_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_members" ADD CONSTRAINT "channel_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_log_review_id_log_reviews_id_fk" FOREIGN KEY ("log_review_id") REFERENCES "public"."log_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_service_log_id_service_logs_id_fk" FOREIGN KEY ("service_log_id") REFERENCES "public"."service_logs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_type_id_document_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."document_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_verified_by_id_users_id_fk" FOREIGN KEY ("verified_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_tasks" ADD CONSTRAINT "form_tasks_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_tasks" ADD CONSTRAINT "form_tasks_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iconnect_entries" ADD CONSTRAINT "iconnect_entries_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iconnect_entries" ADD CONSTRAINT "iconnect_entries_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "log_reviews" ADD CONSTRAINT "log_reviews_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_reviews" ADD CONSTRAINT "qa_reviews_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rent_periods" ADD CONSTRAINT "rent_periods_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rent_shares" ADD CONSTRAINT "rent_shares_rent_period_id_rent_periods_id_fk" FOREIGN KEY ("rent_period_id") REFERENCES "public"."rent_periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rent_shares" ADD CONSTRAINT "rent_shares_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rent_shares" ADD CONSTRAINT "rent_shares_email_id_email_outbox_id_fk" FOREIGN KEY ("email_id") REFERENCES "public"."email_outbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_authorizations" ADD CONSTRAINT "service_authorizations_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_logs" ADD CONSTRAINT "service_logs_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_logs" ADD CONSTRAINT "service_logs_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "utility_bills" ADD CONSTRAINT "utility_bills_rent_period_id_rent_periods_id_fk" FOREIGN KEY ("rent_period_id") REFERENCES "public"."rent_periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_entity" ON "audit_logs" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "audit_time" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "chat_messages_channel_time" ON "chat_messages" USING btree ("channel_id","created_at");--> statement-breakpoint
CREATE INDEX "documents_expiry_idx" ON "documents" USING btree ("expiry_date");--> statement-breakpoint
CREATE INDEX "documents_status_idx" ON "documents" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "log_review_staff_week" ON "log_reviews" USING btree ("staff_id","week_start");--> statement-breakpoint
CREATE INDEX "notifications_user_read" ON "notifications" USING btree ("user_id","read_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rent_period_home_month" ON "rent_periods" USING btree ("home_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "rent_share_period_client" ON "rent_shares" USING btree ("rent_period_id","client_id");--> statement-breakpoint
CREATE INDEX "service_logs_staff_date" ON "service_logs" USING btree ("staff_id","service_date");