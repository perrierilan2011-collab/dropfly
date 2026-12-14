/**
 * Small in-memory sliding-window rate limiter.
 * Adequate for a single free-tier signaling instance. If you scale to
 * multiple instances, move these counters to Redis.
 */
export class SlidingWindow {
  private hits: number[] = [];

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Record a hit. Returns true if the action is allowed. */
  hit(now = Date.now()): boolean {
    this.prune(now);
    if (this.hits.length >= this.limit) return false;
    this.hits.push(now);
    return true;
  }

  get count(): number {
    this.prune(Date.now());
    return this.hits.length;
  }

  reset(): void {
    this.hits = [];
  }

  private prune(now: number): void {
    const cutoff = now - this.windowMs;
    if (this.hits.length === 0) return;
    let index = 0;
    while (index < this.hits.length && this.hits[index] <= cutoff) index += 1;
    if (index > 0) this.hits.splice(0, index);
  }
}

/** Periodically drop empty map entries so long-running servers stay lean. */
export function cleanupMap<K, V>(
  map: Map<K, V>,
  shouldDelete: (value: V) => boolean,
  intervalMs = 60_000,
): NodeJS.Timeout {
  const timer = setInterval(() => {
    for (const [key, value] of map) {
      if (shouldDelete(value)) map.delete(key);
    }
  }, intervalMs);
  timer.unref?.();
  return timer;
}
