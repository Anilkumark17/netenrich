CREATE TYPE "public"."alert_status" AS ENUM('pending', 'processing', 'done', 'duplicate', 'dead');--> statement-breakpoint
CREATE TYPE "public"."incident_status" AS ENUM('open', 'acked', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."lane" AS ENUM('critical', 'normal', 'overflow');--> statement-breakpoint
CREATE TYPE "public"."notification_status" AS ENUM('pending', 'sent', 'failed');--> statement-breakpoint
CREATE TYPE "public"."severity" AS ENUM('critical', 'high', 'medium', 'low');--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" text NOT NULL,
	"alert_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"severity" "severity" NOT NULL,
	"service" text NOT NULL,
	"region" text NOT NULL,
	"check_name" text NOT NULL,
	"payload" jsonb,
	"lane" "lane" NOT NULL,
	"status" "alert_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"last_error" text,
	"dup_count" integer DEFAULT 0 NOT NULL,
	"duplicate_of" uuid,
	"incident_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" text NOT NULL,
	"correlation_key" text NOT NULL,
	"severity" "severity" NOT NULL,
	"status" "incident_status" DEFAULT 'open' NOT NULL,
	"alert_count" integer DEFAULT 1 NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_alert_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acked_at" timestamp with time zone,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"incident_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"status" "notification_status" DEFAULT 'pending' NOT NULL,
	"idempotency_key" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "notifications_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"api_key" text NOT NULL,
	"quota_per_sec" integer DEFAULT 50 NOT NULL,
	"critical_quota_per_sec" integer DEFAULT 10 NOT NULL,
	"oncall_user" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_api_key_unique" UNIQUE("api_key")
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_tenant_alert_uq" ON "alerts" USING btree ("tenant_id","alert_id");--> statement-breakpoint
CREATE INDEX "alerts_queue_idx" ON "alerts" USING btree ("lane","next_attempt_at") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "alerts_fp_idx" ON "alerts" USING btree ("tenant_id","fingerprint","received_at");--> statement-breakpoint
CREATE INDEX "alerts_stuck_idx" ON "alerts" USING btree ("claimed_at") WHERE status = 'processing';--> statement-breakpoint
CREATE UNIQUE INDEX "one_open_incident" ON "incidents" USING btree ("tenant_id","correlation_key") WHERE status = 'open';