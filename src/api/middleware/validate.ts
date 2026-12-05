import type { NextFunction, Request, Response } from 'express';
import { alertBatchSchema, alertSchema } from '../../domain/alert.schema';

export function validate(req: Request, res: Response, next: NextFunction) {
  // Pick the schema up front: a union would hide which field failed.
  const schema = Array.isArray(req.body) ? alertBatchSchema : alertSchema;
  const result = schema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({ error: 'invalid alert', issues: result.error.issues });
  }
  req.alerts = [result.data].flat();
  next();
}
