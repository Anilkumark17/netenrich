import type { NotificationChannel, PageMessage } from './NotificationChannel';

export class ConsoleChannel implements NotificationChannel {
  name = 'console';

  async send(msg: PageMessage) {
    const line = '='.repeat(60);
    console.log(
      `\n${line}\nPAGE  severity=${msg.severity}  tenant=${msg.tenantId}\n${msg.text}\n` +
      `key=${msg.correlationKey}\nincident=${msg.incidentId}\n${line}\n`,
    );
  }
}
