# Alert Ingestion Platform

A multi-tenant service that accepts monitoring alerts, removes duplicates, groups related alerts into incidents and pages the on-call engineer.

Postgres is both the datastore and the queue. There is no Redis and no message broker.

## The problem

During an outage, monitoring tools emit hundreds of alerts for one fault. The platform has to:

| Goal | How it is met |
|---|---|
| Never lose an accepted alert | The API commits to Postgres **before** it returns `202` |
| Never reject during a storm | Over-quota alerts go to an `overflow` lane instead of getting an error |
| Keep critical alerts moving | Each lane has its own independent worker loop |
| Page once per incident, not once per alert | Fingerprint deduplication, incident correlation and idempotent notifications |

## Architecture

```mermaid
flowchart LR
    C[Monitoring tools] -->|POST /v1/alerts| A

    subgraph API[API process]
        A[Auth] --> V[Validate] --> R[Rate limit: pick lane] --> H[Insert]
    end

    H -->|commit, then 202| DB[(Neon Postgres<br/>alerts table = queue)]

    subgraph W[Worker process]
        L[Lane loops<br/>critical / normal / overflow] --> D[Dedup] --> Co[Correlate] --> N[Notify] --> Cm[Complete]
        Cm -->|after commit| E[EventBus] --> S[NotificationService]
    end

    DB -->|FOR UPDATE SKIP LOCKED| L
    S --> Sl[Slack or console]
```

The API and the worker are separate processes. They communicate only through the database, so either can restart without losing accepted alerts.

## How it works

### 1. Ingestion

`POST /v1/alerts` accepts one alert or an array of 1 to 500.

1. **Auth**: the `X-API-Key` header identifies the tenant. Valid keys are cached for 60 seconds.
2. **Validation**: a Zod schema checks the body and returns field-level errors.
3. **Lane assignment**: a per-tenant, per-second counter picks a lane. It never rejects.
4. **Insert**: `ON CONFLICT (tenant_id, alert_id) DO NOTHING` makes client retries safe.
5. **Acknowledge**: `202` is sent only after the insert commits.

| Condition | Lane |
|---|---|
| `critical` severity, within the critical quota (default 10/s) | `critical` |
| Other severity, within the standard quota (default 50/s) | `normal` |
| Anything over quota | `overflow` |

### 2. Postgres as the queue

Workers claim rows atomically:

```sql
UPDATE alerts SET status = 'processing', attempts = attempts + 1, claimed_at = now()
WHERE id IN (
  SELECT id FROM alerts
  WHERE lane = $1 AND status = 'pending' AND next_attempt_at <= now()
  ORDER BY received_at LIMIT $2
  FOR UPDATE SKIP LOCKED
)
RETURNING *;
```

`SKIP LOCKED` lets several workers poll the same table without claiming the same row.

| Lane | Poll interval | Batch size |
|---|---|---|
| `critical` | 200 ms | 50 |
| `normal` | 1000 ms | 200 |
| `overflow` | 1000 ms | 50 |

Each batch is processed 5 alerts at a time. A full batch triggers the next claim immediately.

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> processing: claimed
    processing --> done
    processing --> duplicate
    processing --> pending: error (backoff 2^attempts s)
    processing --> pending: stuck over 60 s
    processing --> dead: 5th failed attempt
```

### 3. Processing pipeline

Each alert runs through a chain of steps inside **one transaction**. A step that does not call `next()` stops the chain.

| Step | Responsibility |
|---|---|
| **Dedup** | If the same fingerprint was processed in the last 5 minutes, mark this alert `duplicate`, link it to the original and stop |
| **Correlate** | Attach the alert to the open incident for its service and region, or open one |
| **Notify** | If the incident is new, record an `incident.opened` event |
| **Complete** | Mark the alert `done` |

Events are emitted only after the transaction commits, so a rollback never pages anyone.

- **Fingerprint**: SHA-256 of `tenant|service|check|region`, first 32 hex characters.
- **Correlation key**: `tenant|service|region`.

Different checks failing on one service therefore produce separate alerts but a single incident.

### 4. Paging

`NotificationService` applies these controls in order:

1. **Throttle**: at most 5 pages per user in a rolling 10 minutes. Extra pages are logged as digest lines.
2. **Idempotency**: a unique key `incident|user|channel` prevents a second send.
3. **Retry**: 3 attempts with 500 ms and 1000 ms backoff. Slack requests time out after 5 seconds.
4. **Circuit breaker**: 5 consecutive failures open it for 30 seconds, during which pages go to the console.
5. **Audit**: the `notifications` row records status, channel, attempts and send time.

Slack is used when `SLACK_WEBHOOK` is set. Otherwise pages print to the worker console.

## Concurrency and failure handling

| Risk | Protection |
|---|---|
| Two workers claim the same alert | `FOR UPDATE SKIP LOCKED` |
| Concurrent copies all pass deduplication | Transaction-scoped advisory lock per tenant and fingerprint |
| Two transactions open the same incident | Partial unique index (one open incident per key) with `ON CONFLICT` upsert |
| A slow alert is requeued and then processed twice | The worker locks the row and re-checks its claim before processing |
| A worker dies mid-processing | Rows stuck for 60 seconds return to `pending` (checked every 30 seconds) |
| A transient processing error | Exponential backoff, then `dead` with `last_error` stored |
| The database is unavailable during ingestion | API returns `503` so the client retries |
| A paging failure | Handled outside the alert transaction; the worker keeps running |

## Data model

| Table | Purpose | Key constraint |
|---|---|---|
| `tenants` | API key, quotas, on-call user | `api_key` unique |
| `alerts` | Alert storage and work queue | `(tenant_id, alert_id)` unique; partial index on pending rows |
| `incidents` | Correlated groups of alerts | One open incident per correlation key |
| `notifications` | Page audit trail | `idempotency_key` unique |

## Design decisions

| Decision | Reason | Trade-off |
|---|---|---|
| Postgres as the queue | One system to run; storing and enqueuing are one atomic write | Polling load; lower throughput ceiling than a broker |
| Overflow lane instead of `429` | Alerts during an incident must not be dropped | Backlog can grow under sustained load |
| Neon WebSocket driver | Works where port 5432 is blocked and still supports transactions | Network round trips dominate latency |
| In-memory rate limit and throttle | Simple, no extra infrastructure | Per process; resets on restart |

**Patterns used:** Chain of Responsibility (pipeline), Factory (channels), Repository (data access), Observer (event bus), Circuit Breaker and bulkhead (lanes).

## Tech stack

TypeScript (ESM, run with `tsx`), Express 5, Neon Postgres, Drizzle ORM, Zod.

## Getting started

**Prerequisites:** Node.js and a Neon database.

Create `.env` in the project root:

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DB?sslmode=require
# Optional: send pages to Slack
SLACK_WEBHOOK=https://hooks.slack.com/services/...
```

```bash
npm install
npm run db:migrate
npm run db:seed      # tenants: acme (acme_key), beta (beta_key)
```

Run each process in its own terminal:

```bash
npm run api          # http://localhost:3000
npm run worker
```

After changing `src/db/schema.ts`, run `npm run db:generate` and then `npm run db:migrate`.

## API

### `POST /v1/alerts`

Header: `X-API-Key: <tenant key>`

```json
{
  "alert_id": "a-1001",
  "service": "payments-api",
  "region": "ap-south-1",
  "check": "health_check_failed",
  "severity": "critical",
  "payload": { "status": 503 }
}
```

`severity` is `critical`, `high`, `medium` or `low`. `timestamp` and `payload` are optional; `timestamp` is accepted but not stored.

Response `202`:

```json
{ "accepted": 1, "new": 1, "duplicates": 0, "lanes": { "critical": 1, "normal": 0, "overflow": 0 } }
```

Here `duplicates` counts repeated `alert_id` values. Fingerprint duplicates are detected later by the worker.

| Status | Meaning |
|---|---|
| `202` | Stored |
| `400` | Invalid JSON or invalid alert |
| `401` | Missing or invalid API key |
| `503` | Temporary failure, retry |

### `GET /health`

Returns `200` when the database is reachable, otherwise `503`.

## Demo script (PowerShell)

With the API and worker running:

```powershell
$u = 'http://localhost:3000/v1/alerts'
$h = @{ 'X-API-Key' = 'acme_key' }
$run = Get-Random
$service = "demo-$run"   # a new service name opens a new incident

function Send-Alert($id, $check) {
  $b = @{ alert_id=$id; service=$service; region='ap-south-1'; check=$check; severity='critical' } | ConvertTo-Json
  Invoke-RestMethod $u -Method Post -Headers $h -ContentType 'application/json' -Body $b | Out-Null
}

# Alert storm: 25 alerts, 2 distinct checks
1..20 | ForEach-Object { Send-Alert "hc-$run-$_" 'health_check_failed' }
1..5  | ForEach-Object { Send-Alert "lat-$run-$_" 'latency_high' }
```

Verify in the Neon SQL Editor:

```sql
select status, count(*) from alerts where service like 'demo-%' group by 1;
select correlation_key, alert_count, status from incidents order by opened_at desc limit 5;
select incident_id, channel, status, attempts, sent_at from notifications order by created_at desc limit 5;
```

**Expected for one run:** 25 alerts become 2 `done` and 23 `duplicate`, in 1 incident, with 1 page. After 5 pages in 10 minutes, the throttle suppresses further pages.

## Project structure

```
src/
  api/            server, routes, middleware (auth, validate, rate limit)
  config/         database client and transaction type
  db/             Drizzle schema
  domain/         alert schema, fingerprinting
  queues/         claim, fail and requeue operations
  repositories/   alert and incident queries
  workers/        lane loops and pipeline steps
  notify/         event bus, channels, circuit breaker, paging service
scripts/          migrate, seed
drizzle/          SQL migrations
```

## Observed performance

These are single manual runs from a development machine against a Neon database in `us-east-2`, not a benchmark.

- About 40 alerts processed in about 30 seconds.
- One page delivered to the console about 5.5 seconds after the alert was received.

The likely cause is network round trips plus serialization of same-fingerprint alerts. This has not been profiled.

## Known limitations

- No endpoint to acknowledge or resolve incidents. Resolve manually with `update incidents set status = 'resolved', resolved_at = now() where id = '...';`
- A `failed` page is not retried later.
- A worker crash between commit and send loses that page.
- Console fallback marks a page `sent` even though no person may see it.
- Rate limits and page throttles are held per process.
- A request body over 2 MB returns `503` instead of `413`.
- No automated tests or load test yet (`npm run load` and `npm run check` are placeholders).

## Next steps

1. Transactional outbox, so pages survive crashes and failures are retried.
2. Acknowledge and resolve endpoints with escalation.
3. Run the worker close to the database and process batches with fewer round trips.
4. Load test and automated tests.
