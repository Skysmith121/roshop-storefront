/**
 * Tiny in-memory TTL cache with a size cap. It lives inside one Worker isolate: it costs nothing, needs no storage, and simply
 * starts empty after a restart. It only reduces repeat calls to Roblox; correctness never depends on it.
 */
export class TtlCache<V> {
  private readonly map = new Map<string, { value: V; expires: number }>();
  constructor(private readonly maxEntries: number, private readonly now: () => number = Date.now) {}

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expires <= this.now()) { this.map.delete(key); return undefined; }
    return hit.value;
  }

  set(key: string, value: V, ttlMs: number): void {
    this.map.delete(key);                                              // re-inserting moves the key to the "newest" end
    this.map.set(key, { value, expires: this.now() + ttlMs });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  clear(): void { this.map.clear(); }
}
