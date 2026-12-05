import type { Tx } from '../../config/tx';
import type { ClaimedAlert } from '../../queues/AlertQueue';

export interface DomainEvent {
  name: string;
  data: Record<string, unknown>;
}

export interface Context {
  tx: Tx;
  alert: ClaimedAlert & { incidentId?: string };
  incidentId?: string;
  isNewIncident?: boolean;
  events: DomainEvent[];
}

export interface Step {
  handle(ctx: Context, next: () => Promise<void>): Promise<void>;
}

/** Chain of Responsibility: a step that skips next() stops the chain. */
export class Pipeline {
  private steps: Step[];

  constructor(steps: Step[]) {
    this.steps = steps;
  }

  run(ctx: Context): Promise<void> {
    const dispatch = async (i: number): Promise<void> => {
      await this.steps[i]?.handle(ctx, () => dispatch(i + 1));
    };
    return dispatch(0);
  }
}
