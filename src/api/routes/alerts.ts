import { Router } from 'express';
import type { NewAlert } from '../../db/schema';
import { fingerprint } from '../../domain/fingerprint';
import { alertRepo } from '../../repositories/AlertRepository';
import { auth } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';

export const alertsRouter = Router();

alertsRouter.post('/v1/alerts', auth, validate, rateLimit, async (req, res) => {
  const tenantId = req.tenant!.id;
  const rows: NewAlert[] = req.alerts!.map((a, i) => ({
    tenantId,
    alertId: a.alert_id,
    fingerprint: fingerprint(tenantId, a),
    severity: a.severity,
    service: a.service,
    region: a.region,
    checkName: a.check,
    payload: a.payload,
    lane: req.lanes![i],
  }));

  // The insert is committed once this resolves; only then acknowledge.
  const inserted = await alertRepo.insertMany(rows);

  const lanes = { critical: 0, normal: 0, overflow: 0 };
  for (const lane of req.lanes!) lanes[lane]++;

  res.status(202).json({
    accepted: rows.length,
    new: inserted.length,
    duplicates: rows.length - inserted.length,
    lanes,
  });
});
