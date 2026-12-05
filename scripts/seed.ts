import { db, pool } from '../src/config/db';
import { tenants } from '../src/db/schema';

await db.insert(tenants).values([
  { id: 'acme', name: 'Acme Corp', apiKey: 'acme_key', quotaPerSec: 50, criticalQuotaPerSec: 10, oncallUser: 'anil' },
  { id: 'beta', name: 'Beta Labs', apiKey: 'beta_key', quotaPerSec: 50, criticalQuotaPerSec: 10, oncallUser: 'anil' },
]).onConflictDoNothing();

console.table(await db.select().from(tenants));
await pool.end();
