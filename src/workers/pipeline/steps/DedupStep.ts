import type { AlertRepository } from '../../../repositories/AlertRepository';
import type { Context, Step } from '../Pipeline';

export class DedupStep implements Step {
  private alerts: AlertRepository;

  constructor(alerts: AlertRepository) {
    this.alerts = alerts;
  }

  async handle({ tx, alert }: Context, next: () => Promise<void>) {
    const prev = await this.alerts.findRecentDone(tx, alert.tenantId, alert.fingerprint, alert.id);
    if (!prev) return next();

    await this.alerts.markDuplicate(tx, alert.id, prev.id, prev.incidentId);
    await this.alerts.incDup(tx, prev.id);
  }
}
