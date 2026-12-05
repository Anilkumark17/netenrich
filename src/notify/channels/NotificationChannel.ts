export interface PageMessage {
  incidentId: string;
  tenantId: string;
  severity: string;
  correlationKey: string;
  alertCount: number;
  text: string;
}

export interface NotificationChannel {
  name: string;
  send(msg: PageMessage): Promise<void>;
}
