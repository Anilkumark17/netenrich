import { eq } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../../config/db';
import { tenants, type Tenant } from '../../db/schema';
import type { AlertInput, Lane } from '../../domain/alert.schema';

declare global {
  namespace Express {
    interface Request {
      tenant?: Tenant;
      alerts?: AlertInput[];
      lanes?: Lane[];
    }
  }
}

const TTL_MS = 60_000;
// Only valid keys are cached, so random keys cannot grow the map.
const cache = new Map<string, { tenant: Tenant; expiresAt: number }>();

export async function auth(req: Request, res: Response, next: NextFunction) {
  const apiKey = req.get('X-API-Key');
  if (!apiKey) return res.status(401).json({ error: 'missing API key' });

  const hit = cache.get(apiKey);
  let tenant = hit && hit.expiresAt > Date.now() ? hit.tenant : undefined;

  if (!tenant) {
    tenant = await db.query.tenants.findFirst({ where: eq(tenants.apiKey, apiKey) });
    if (!tenant) return res.status(401).json({ error: 'invalid API key' });
    cache.set(apiKey, { tenant, expiresAt: Date.now() + TTL_MS });
  }

  req.tenant = tenant;
  next();
}
