import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { db as defaultDb } from '../config/db';
import type { Tx } from '../config/tx';
import { alerts, type NewAlert } from '../db/schema';

export class AlertRepository {
  private db: typeof defaultDb;

  constructor(db: typeof defaultDb = defaultDb) {
    this.db = db;
  }

  /** Returns only the rows actually inserted; duplicates are skipped. */
  insertMany(rows: NewAlert[]) {
    return this.db
      .insert(alerts)
      .values(rows)
      .onConflictDoNothing({ target: [alerts.tenantId, alerts.alertId] })
      .returning({ alertId: alerts.alertId });
  }

  /** Locks the row. False if the claim was lost, e.g. requeued as stuck. */
  async lockClaimed(tx: Tx, id: string, attempts: number) {
    const rows = await tx
      .select({ id: alerts.id })
      .from(alerts)
      .where(and(eq(alerts.id, id), eq(alerts.status, 'processing'), eq(alerts.attempts, attempts)))
      .for('update');
    return rows.length === 1;
  }

  async findRecentDone(tx: Tx, tenantId: string, fingerprint: string, excludeId: string) {
    // Serialize alerts with the same fingerprint until commit. Without this,
    // concurrent copies all see no 'done' row and none is marked duplicate.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tenantId + '|' + fingerprint}))`);

    const [prev] = await tx
      .select({ id: alerts.id, incidentId: alerts.incidentId })
      .from(alerts)
      .where(and(
        eq(alerts.tenantId, tenantId),
        eq(alerts.fingerprint, fingerprint),
        eq(alerts.status, 'done'),
        ne(alerts.id, excludeId),
        sql`${alerts.receivedAt} > now() - interval '5 minutes'`,
      ))
      .orderBy(desc(alerts.receivedAt))
      .limit(1);
    return prev;
  }

  async markDuplicate(tx: Tx, id: string, duplicateOf: string, incidentId: string | null) {
    await tx
      .update(alerts)
      .set({ status: 'duplicate', duplicateOf, incidentId, processedAt: sql`now()` })
      .where(eq(alerts.id, id));
  }

  async incDup(tx: Tx, id: string) {
    await tx.update(alerts).set({ dupCount: sql`${alerts.dupCount} + 1` }).where(eq(alerts.id, id));
  }

  async setIncident(tx: Tx, id: string, incidentId: string) {
    await tx.update(alerts).set({ incidentId }).where(eq(alerts.id, id));
  }

  async markDone(tx: Tx, id: string) {
    await tx.update(alerts).set({ status: 'done', processedAt: sql`now()` }).where(eq(alerts.id, id));
  }
}

export const alertRepo = new AlertRepository();
