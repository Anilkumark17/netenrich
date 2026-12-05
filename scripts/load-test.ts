import 'dotenv/config';
import { pool } from '../src/config/db';

const API = 'http://localhost:3000/v1/alerts';
const TOTAL = Number(process.argv[2] ?? 2000);
const BATCH = 500;
const PARALLEL = 4;
const run = Date.now().toString(36);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const post = (key: string, body: unknown) =>
  fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify(body),
  }).then((r) => r.json());

// Acme storm: same service, region, check → one fingerprint, one incident
const acme = (i: number) => ({
  alert_id: `acme-${run}-${i}`,
  service: 'payments-api',
  region: 'ap-south-1',
  check: 'health_check_failed',
  severity: i < 10 ? 'critical' : 'high',
});

const batches: any[][] = [];
for (let i = 0; i < TOTAL; i += BATCH)
  batches.push(Array.from({ length: Math.min(BATCH, TOTAL - i) }, (_, j) => acme(i + j)));

const lanes: Record<string, number> = {};
let accepted = 0;

console.log(`run ${run}: sending ${TOTAL} Acme alerts`);
const t0 = Date.now();

const burst = (async () => {
  for (let i = 0; i < batches.length; i += PARALLEL) {
    const rs: any[] = await Promise.all(batches.slice(i, i + PARALLEL).map((b) => post('acme_key', b)));
    for (const r of rs) {
      accepted += r.accepted ?? 0;
      for (const [k, v] of Object.entries(r.lanes ?? {})) lanes[k] = (lanes[k] ?? 0) + (v as number);
    }
  }
})();

// Beta sends one critical alert in the middle of Acme's burst
await sleep(300);
const betaId = `beta-${run}`;
const tBeta = Date.now();
await post('beta_key', {
  alert_id: betaId, service: 'auth-api', region: 'ap-south-1',
  check: 'login_errors', severity: 'critical',
});

await burst;
console.log(`ingest: ${accepted} accepted in ${Date.now() - t0} ms`, lanes);

// Beta latency
let betaMs = -1;
for (let i = 0; i < 300; i++) {
  const r = await pool.query(`select status from alerts where tenant_id='beta' and alert_id=$1`, [betaId]);
  if (['done', 'duplicate'].includes(r.rows[0]?.status)) { betaMs = Date.now() - tBeta; break; }
  await sleep(200);
}
console.log(`beta critical processed in ${betaMs} ms during the Acme burst`);

// Drain progress
const like = `acme-${run}-%`;
for (;;) {
  const r = await pool.query(
    `select status, count(*)::int n from alerts where alert_id like $1 group by 1`, [like]);
  const m = Object.fromEntries(r.rows.map((x) => [x.status, x.n]));
  console.log('progress', m);
  if (!m.pending && !m.processing) break;
  await sleep(2000);
}
const drainMs = Date.now() - t0;

// Summary
const s = await pool.query(`
  select count(*)::int as stored,
         count(*) filter (where status='done')::int as done,
         count(*) filter (where status='duplicate')::int as duplicates,
         count(*) filter (where status='dead')::int as dead,
         count(distinct incident_id)::int as incidents
  from alerts where alert_id like $1`, [like]);
const p = await pool.query(`
  select count(*)::int as pages from notifications
  where incident_id in (select distinct incident_id from alerts where alert_id like $1)`, [like]);

console.table({
  sent: TOTAL,
  ...s.rows[0],
  pages: p.rows[0].pages,
  beta_latency_ms: betaMs,
  total_time_ms: drainMs,
});
await pool.end();
