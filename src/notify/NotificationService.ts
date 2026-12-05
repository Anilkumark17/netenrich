import { setTimeout as sleep } from 'node:timers/promises';
import { eq } from 'drizzle-orm';
import { db } from '../config/db';
import { incidents, notifications, tenants } from '../db/schema';
import { ChannelFactory } from './ChannelFactory';
import { CircuitBreaker } from './CircuitBreaker';
import type { NotificationChannel, PageMessage } from './channels/NotificationChannel';

export interface IncidentOpened {
  incidentId: string;
  tenantId: string;
  correlationKey: string;
  severity: string;
  service: string;
  region: string;
  receivedAt: Date;
}

const MAX_PAGES = 5;
const WINDOW_MS = 10 * 60_000;
const ATTEMPTS = 3;

export class NotificationService {
  private channel: NotificationChannel;
  private fallback: NotificationChannel;
  private breaker = new CircuitBreaker();
  private sentTimes = new Map<string, number[]>();

  constructor(channel = ChannelFactory.getDefault(), fallback = ChannelFactory.create('console')) {
    this.channel = channel;
    this.fallback = fallback;
  }

  async page(event: IncidentOpened) {
    const { incidentId, tenantId, correlationKey, severity } = event;
    const [tenant, incident] = await Promise.all([
      db.query.tenants.findFirst({ where: eq(tenants.id, tenantId) }),
      db.query.incidents.findFirst({ where: eq(incidents.id, incidentId) }),
    ]);
    if (!tenant || !incident) throw new Error(`missing tenant or incident for ${incidentId}`);
    const user = tenant.oncallUser;

    // Reserve the slot before any await, so concurrent pages cannot exceed the cap.
    const now = Date.now();
    const recent = (this.sentTimes.get(user) ?? []).filter((t) => now - t < WINDOW_MS);
    this.sentTimes.set(user, recent);
    if (recent.length >= MAX_PAGES) {
      console.log(`[digest] suppressed page for ${user}: ${correlationKey}`);
      return;
    }
    recent.push(now);

    const [row] = await db
      .insert(notifications)
      .values({
        incidentId,
        userId: user,
        channel: this.channel.name,
        idempotencyKey: `${incidentId}|${user}|${this.channel.name}`,
      })
      .onConflictDoNothing({ target: notifications.idempotencyKey })
      .returning({ id: notifications.id });
    if (!row) {
      recent.splice(recent.indexOf(now), 1); // nothing sent, free the slot
      return;
    }

    const icon = severity === 'critical' ? '🔴' : '🟠';
    const result = await this.deliver({
      incidentId,
      tenantId,
      severity,
      correlationKey,
      alertCount: incident.alertCount,
      text: `${icon} P1 [${tenantId}] ${event.service} in ${event.region} is failing. ` +
        `Incident ${incidentId.slice(0, 8)}, ${incident.alertCount} alerts so far.`,
    });
    const latency = Date.now() - event.receivedAt.getTime();

    await db
      .update(notifications)
      .set({
        status: result.ok ? 'sent' : 'failed',
        channel: result.channel,
        attempts: result.attempts,
        sentAt: result.ok ? new Date() : null,
      })
      .where(eq(notifications.id, row.id));

    console.log(result.ok
      ? `paged ${user} for ${correlationKey} in ${latency} ms`
      : `FAILED to page ${user} for ${correlationKey} after ${result.attempts} attempts`);
  }

  /** Retries with backoff. Uses the console fallback while the breaker is open. */
  private async deliver(msg: PageMessage) {
    let channel = this.channel;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      channel = this.breaker.isOpen ? this.fallback : this.channel;
      try {
        await channel.send(msg);
        if (channel === this.channel) this.breaker.success();
        return { ok: true, channel: channel.name, attempts: attempt + 1 };
      } catch (err: any) {
        if (channel === this.channel) this.breaker.failure();
        console.error(`${channel.name} send failed (attempt ${attempt + 1}):`, err?.message ?? err);
        if (attempt < ATTEMPTS - 1) await sleep(500 * 2 ** attempt);
      }
    }
    return { ok: false, channel: channel.name, attempts: ATTEMPTS };
  }
}

export const notificationService = new NotificationService();
