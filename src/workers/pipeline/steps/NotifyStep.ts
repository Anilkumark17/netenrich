import { correlationKey } from '../../../domain/fingerprint';
import type { Context, Step } from '../Pipeline';

export class NotifyStep implements Step {
  async handle(ctx: Context, next: () => Promise<void>) {
    const { alert, incidentId } = ctx;
    if (ctx.isNewIncident) {
      ctx.events.push({
        name: 'incident.opened',
        data: {
          incidentId,
          tenantId: alert.tenantId,
          correlationKey: correlationKey(alert.tenantId, alert),
          severity: alert.severity,
          service: alert.service,
          region: alert.region,
          receivedAt: alert.receivedAt,
        },
      });
    }
    await next();
  }
}
