import type { NextFunction, Request, Response } from 'express';
import type { Lane } from '../../domain/alert.schema';

type Window = { second: number; critical: number; other: number };

// In-process fixed one-second window per tenant. Never rejects.
const windows = new Map<string, Window>();

export function rateLimit(req: Request, _res: Response, next: NextFunction) {
  const tenant = req.tenant!;
  const second = Math.floor(Date.now() / 1000);

  let w = windows.get(tenant.id);
  if (!w || w.second !== second) {
    w = { second, critical: 0, other: 0 };
    windows.set(tenant.id, w);
  }

  req.lanes = req.alerts!.map((alert): Lane => {
    if (alert.severity === 'critical') {
      return ++w.critical <= tenant.criticalQuotaPerSec ? 'critical' : 'overflow';
    }
    return ++w.other <= tenant.quotaPerSec ? 'normal' : 'overflow';
  });
  next();
}
