import { sql } from 'drizzle-orm';
import { db } from '../config/db';
import type { Lane } from '../domain/alert.schema';

const MAX_ATTEMPTS = 5;

export interface ClaimedAlert {
  id: string;
  tenantId: string;
  fingerprint: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  service: string;
  region: string;
  attempts: number;
  receivedAt: Date;
}

export class AlertQueue {
  async claim(lane: Lane, n: number): Promise<ClaimedAlert[]> {
    const { rows } = await db.execute(sql`
      UPDATE alerts SET status = 'processing', attempts = attempts + 1, claimed_at = now()
      WHERE id IN (
        SELECT id FROM alerts
        WHERE lane = ${lane} AND status = 'pending' AND next_attempt_at <= now()
        ORDER BY received_at LIMIT ${n}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *`);

    // Raw SQL returns snake_case columns.
    return rows.map((r: any) => ({
      id: r.id,
      tenantId: r.tenant_id,
      fingerprint: r.fingerprint,
      severity: r.severity,
      service: r.service,
      region: r.region,
      attempts: r.attempts,
      receivedAt: new Date(r.received_at),
    }));
  }

  async fail(id: string, error: string) {
    await db.execute(sql`
      UPDATE alerts SET
        status = (CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'dead' ELSE 'pending' END)::alert_status,
        next_attempt_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN next_attempt_at
                               ELSE now() + make_interval(secs => power(2, attempts)) END,
        last_error = ${error}
      WHERE id = ${id} AND status = 'processing'`);
  }

  async requeueStuck() {
    await db.execute(sql`
      UPDATE alerts SET status = 'pending'
      WHERE status = 'processing' AND claimed_at < now() - interval '60 seconds'`);
  }
}

export const alertQueue = new AlertQueue();
