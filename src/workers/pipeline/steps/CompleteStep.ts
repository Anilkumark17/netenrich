import type { AlertRepository } from '../../../repositories/AlertRepository';
import type { Context, Step } from '../Pipeline';

export class CompleteStep implements Step {
  private alerts: AlertRepository;

  constructor(alerts: AlertRepository) {
    this.alerts = alerts;
  }

  async handle({ tx, alert }: Context, next: () => Promise<void>) {
    await this.alerts.markDone(tx, alert.id);
    await next();
  }
}
