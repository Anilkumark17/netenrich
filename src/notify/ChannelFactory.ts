import { ConsoleChannel } from './channels/ConsoleChannel';
import type { NotificationChannel } from './channels/NotificationChannel';
import { SlackChannel } from './channels/SlackChannel';

export class ChannelFactory {
  static create(type: 'slack' | 'console'): NotificationChannel {
    if (type === 'console') return new ConsoleChannel();
    const webhook = process.env.SLACK_WEBHOOK;
    if (!webhook) throw new Error('SLACK_WEBHOOK is not set');
    return new SlackChannel(webhook);
  }

  static getDefault(): NotificationChannel {
    return ChannelFactory.create(process.env.SLACK_WEBHOOK ? 'slack' : 'console');
  }
}
