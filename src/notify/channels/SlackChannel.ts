import type { NotificationChannel, PageMessage } from './NotificationChannel';

export class SlackChannel implements NotificationChannel {
  name = 'slack';
  private webhook: string;

  constructor(webhook: string) {
    this.webhook = webhook;
  }

  async send({ text }: PageMessage) {
    const res = await fetch(this.webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Slack responded ${res.status}`);
  }
}
