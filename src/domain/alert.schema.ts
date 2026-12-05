import { z } from 'zod';

export const alertSchema = z.object({
  alert_id: z.string().min(1),
  service: z.string().min(1),
  region: z.string().min(1),
  check: z.string().min(1),
  severity: z.enum(['critical', 'high', 'medium', 'low']),
  timestamp: z.union([z.string(), z.number()]).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const alertBatchSchema = z.array(alertSchema).min(1).max(500);

export type AlertInput = z.infer<typeof alertSchema>;
export type Lane = 'critical' | 'normal' | 'overflow';
