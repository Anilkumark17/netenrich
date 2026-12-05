import { correlationKey } from '../../../domain/fingerprint';
import type { AlertRepository } from '../../../repositories/AlertRepository';
import type { IncidentRepository } from '../../../repositories/IncidentRepository';
import type { Context, Step } from '../Pipeline';

export class CorrelateStep implements Step {
  private incidents: IncidentRepository;
  private alerts: AlertRepository;

  constructor(incidents: IncidentRepository, alerts: AlertRepository) {
    this.incidents = incidents;
    this.alerts = alerts;
  }

  async handle(ctx: Context, next: () => Promise<void>) {
    const { tx, alert } = ctx;
    const incident = await this.incidents.upsertOpen(
      tx, alert.tenantId, correlationKey(alert.tenantId, alert), alert.severity,
    );
    ctx.incidentId = incident.id;
    ctx.isNewIncident = incident.inserted;
    alert.incidentId = incident.id;
    await this.alerts.setIncident(tx, alert.id, incident.id);
    await next();
  }
}
