import { sql } from 'drizzle-orm';
import {
  pgTable, pgEnum, uuid, text, integer, jsonb, timestamp, index, uniqueIndex,
} from 'drizzle-orm/pg-core';

// enums
export const laneEnum = pgEnum('lane', ['critical', 'normal', 'overflow']);
export const severityEnum = pgEnum('severity', ['critical', 'high', 'medium', 'low']);
export const alertStatusEnum = pgEnum('alert_status', [
  'pending', 'processing', 'done', 'duplicate', 'dead',
]);
export const incidentStatusEnum = pgEnum('incident_status', ['open', 'acked', 'resolved']);
export const notificationStatusEnum = pgEnum('notification_status', ['pending', 'sent', 'failed']);

const ts = (name: string) => timestamp(name, { withTimezone: true });

// tenants
export const tenants = pgTable('tenants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  apiKey: text('api_key').notNull().unique(),
  quotaPerSec: integer('quota_per_sec').notNull().default(50),
  criticalQuotaPerSec: integer('critical_quota_per_sec').notNull().default(10),
  oncallUser: text('oncall_user').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// incidents
export const incidents = pgTable('incidents', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  correlationKey: text('correlation_key').notNull(),
  severity: severityEnum('severity').notNull(),
  status: incidentStatusEnum('status').notNull().default('open'),
  alertCount: integer('alert_count').notNull().default(1),
  openedAt: ts('opened_at').notNull().defaultNow(),
  lastAlertAt: ts('last_alert_at').notNull().defaultNow(),
  ackedAt: ts('acked_at'),
  resolvedAt: ts('resolved_at'),
}, (t) => [
  // only one open incident per correlation key
  uniqueIndex('one_open_incident')
    .on(t.tenantId, t.correlationKey)
    .where(sql`status = 'open'`),
]);

// alerts: storage + queue
export const alerts = pgTable('alerts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  alertId: text('alert_id').notNull(),
  fingerprint: text('fingerprint').notNull(),
  severity: severityEnum('severity').notNull(),
  service: text('service').notNull(),
  region: text('region').notNull(),
  checkName: text('check_name').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>(),

  lane: laneEnum('lane').notNull(),
  status: alertStatusEnum('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: ts('next_attempt_at').notNull().defaultNow(),
  claimedAt: ts('claimed_at'),
  lastError: text('last_error'),

  dupCount: integer('dup_count').notNull().default(0),
  duplicateOf: uuid('duplicate_of'),
  incidentId: uuid('incident_id').references(() => incidents.id),
  receivedAt: ts('received_at').notNull().defaultNow(),
  processedAt: ts('processed_at'),
}, (t) => [
  uniqueIndex('alerts_tenant_alert_uq').on(t.tenantId, t.alertId),
  index('alerts_queue_idx').on(t.lane, t.nextAttemptAt).where(sql`status = 'pending'`),
  index('alerts_fp_idx').on(t.tenantId, t.fingerprint, t.receivedAt),
  index('alerts_stuck_idx').on(t.claimedAt).where(sql`status = 'processing'`),
]);

// notifications
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  incidentId: uuid('incident_id').notNull().references(() => incidents.id),
  userId: text('user_id').notNull(),
  channel: text('channel').notNull(),
  status: notificationStatusEnum('status').notNull().default('pending'),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  attempts: integer('attempts').notNull().default(0),
  createdAt: ts('created_at').notNull().defaultNow(),
  sentAt: ts('sent_at'),
});

export type Tenant = typeof tenants.$inferSelect;
export type Alert = typeof alerts.$inferSelect;
export type NewAlert = typeof alerts.$inferInsert;
export type Incident = typeof incidents.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
