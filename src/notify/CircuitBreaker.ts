/** Opens for openMs after `threshold` consecutive failures. */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;
  private threshold: number;
  private openMs: number;

  constructor(threshold = 5, openMs = 30_000) {
    this.threshold = threshold;
    this.openMs = openMs;
  }

  get isOpen() {
    return Date.now() < this.openUntil;
  }

  success() {
    this.failures = 0;
  }

  failure() {
    if (++this.failures >= this.threshold) this.openUntil = Date.now() + this.openMs;
  }
}
