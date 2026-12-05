import { sql } from 'drizzle-orm';
import type { Tx } from '../config/tx';

export class IncidentRepository {
  /** Race-safe: relies on the partial unique index for open incidents. */
  async upsertOpen(tx: Tx, tenantId: string, correlationKey: string, severity: string) {
    const { rows } = await tx.execute(sql`
      INSERT INTO incidents (tenant_id, correlation_key, severity)
      VALUES (${tenantId}, ${correlationKey}, ${severity})
      ON CONFLICT (tenant_id, correlation_key) WHERE status = 'open'
      DO UPDATE SET alert_count = incidents.alert_count + 1, last_alert_at = now()
      RETURNING id, (xmax = 0) AS inserted`);
    return rows[0] as { id: string; inserted: boolean };
  }
}

export const incidentRepo = new IncidentRepository();
