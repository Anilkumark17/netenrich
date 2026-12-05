import { setTimeout as sleep } from 'node:timers/promises';
import { db, pool } from '../config/db';
import type { Lane } from '../domain/alert.schema';
import { eventBus } from '../notify/EventBus';
import { notificationService, type IncidentOpened } from '../notify/NotificationService';
import { alertQueue, type ClaimedAlert } from '../queues/AlertQueue';
import { alertRepo } from '../repositories/AlertRepository';
import { incidentRepo } from '../repositories/IncidentRepository';
import { Pipeline, type DomainEvent } from './pipeline/Pipeline';
import { CompleteStep } from './pipeline/steps/CompleteStep';
import { CorrelateStep } from './pipeline/steps/CorrelateStep';
import { DedupStep } from './pipeline/steps/DedupStep';
import { NotifyStep } from './pipeline/steps/NotifyStep';

const LANES: { lane: Lane; pollMs: number; batch: number }[] = [
  { lane: 'critical', pollMs: 200, batch: 50 },
  { lane: 'normal', pollMs: 1000, batch: 200 },
  { lane: 'overflow', pollMs: 1000, batch: 50 },
];
const CONCURRENCY = 5;

const pipeline = new Pipeline([
  new DedupStep(alertRepo),
  new CorrelateStep(incidentRepo, alertRepo),
  new NotifyStep(),
  new CompleteStep(alertRepo),
]);

// Paging runs outside the alert transaction; its errors never reach the lane loops.
const paging = new Set<Promise<void>>();
eventBus.on('incident.opened', (e: IncidentOpened) => {
  console.log('incident.opened', e.incidentId, e.correlationKey);
  const p: Promise<void> = notificationService.page(e)
    .catch((err) => console.error('paging failed:', err))
    .finally(() => paging.delete(p));
  paging.add(p);
});

async function processAlert(alert: ClaimedAlert) {
  let events: DomainEvent[] = [];
  try {
    await db.transaction(async (tx) => {
      if (!(await alertRepo.lockClaimed(tx, alert.id, alert.attempts))) return;
      const ctx = { tx, alert: { ...alert }, events: [] as DomainEvent[] };
      await pipeline.run(ctx);
      events = ctx.events;
    });
  } catch (err: any) {
    console.error(`alert ${alert.id} failed:`, err);
    // If this also fails, requeueStuck recovers the row.
    await alertQueue.fail(alert.id, String(err?.cause?.message ?? err?.message ?? err))
      .catch((e) => console.error('could not record failure:', e));
    return;
  }
  // Committed. A listener error must not fail the alert.
  for (const e of events) {
    try {
      eventBus.emit(e.name, e.data);
    } catch (err) {
      console.error(`listener for ${e.name} failed:`, err);
    }
  }
}

const stop = new AbortController();

async function runLane({ lane, pollMs, batch }: (typeof LANES)[number]) {
  while (!stop.signal.aborted) {
    let claimed = 0;
    try {
      const started = Date.now();
      const alerts = await alertQueue.claim(lane, batch);
      claimed = alerts.length;
      for (let i = 0; i < alerts.length; i += CONCURRENCY) {
        await Promise.all(alerts.slice(i, i + CONCURRENCY).map(processAlert));
      }
      // Idle polls are not logged.
      if (claimed) console.log(`lane=${lane} claimed=${claimed} ms=${Date.now() - started}`);
    } catch (err) {
      console.error(`lane=${lane} error:`, err);
    }
    if (claimed < batch) {
      await sleep(pollMs, undefined, { signal: stop.signal }).catch(() => {});
    }
  }
}

const requeueTimer = setInterval(
  () => alertQueue.requeueStuck().catch((err) => console.error('requeueStuck failed:', err)),
  30_000,
);
const loops = LANES.map(runLane);
console.log('worker started');

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('shutting down');
  clearInterval(requeueTimer);
  stop.abort();
  await Promise.all(loops);
  await Promise.all(paging);
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
