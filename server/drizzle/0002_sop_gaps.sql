CREATE TABLE "archived_records" (
	"id" text PRIMARY KEY NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"data" jsonb NOT NULL,
	"removed_by_id" text,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"keep_until" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document_types" ADD COLUMN "required_within_days" integer;--> statement-breakpoint
ALTER TABLE "document_types" ADD COLUMN "rule" text;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "wsc_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "service_authorizations" ADD COLUMN "rate_category" text;--> statement-breakpoint
ALTER TABLE "service_logs" ADD COLUMN "evv" text;--> statement-breakpoint
ALTER TABLE "service_logs" ADD COLUMN "evv_reason" text;