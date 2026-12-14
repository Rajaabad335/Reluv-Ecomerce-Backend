/**
 * Bounded in-memory caches with TTL expiration, periodic unref'd sweeping,
 * and oldest-first capacity eviction so long-lived server processes never
 * accumulate unbounded OTP, session, or webhook deduplication entries.
 */

export interface BoundedTtlMapOptions {
  /** Entry time-to-live in milliseconds. */
  ttlMs: number;
  /** Maximum number of entries retained in memory at any time. */
  maxEntries: number;
  /** Optional periodic sweep interval in milliseconds (defaults to min(ttlMs, 5m)). */
  sweepIntervalMs?: number;
}

interface StoredEntry<V> {
  value: V;
  expiresAt: number;
}

const activeStores = new Set<{ purgeExpired: () => number; clear: () => void }>();

export function purgeAllBoundedStores(): number {
  let removed = 0;
  for (const store of activeStores) {
    removed += store.purgeExpired();
  }
  return removed;
}

export class BoundedTtlMap<K, V> {
  private readonly store = new Map<K, StoredEntry<V>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(options: BoundedTtlMapOptions) {
    this.ttlMs = Math.max(1000, options.ttlMs);
    this.maxEntries = Math.max(1, options.maxEntries);

    const sweepMs = Math.max(
      10_000,
      Math.min(options.sweepIntervalMs ?? this.ttlMs, 5 * 60 * 1000),
    );
    this.sweepTimer = setInterval(() => {
      this.purgeExpired();
    }, sweepMs);
    // Allow Node to exit cleanly even if the sweep timer is active.
    this.sweepTimer.unref();

    activeStores.add(this);
  }

  get size(): number {
    this.purgeExpired();
    return this.store.size;
  }

  set(key: K, value: V, customTtlMs?: number): this {
    const ttl = Math.max(1000, customTtlMs ?? this.ttlMs);
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      this.purgeExpired();
      while (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value as K | undefined;
        if (oldestKey === undefined) break;
        this.store.delete(oldestKey);
      }
    }

    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttl,
    });
    return this;
  }

  get(key: K): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  has(key: K): boolean {
    return this.get(key) !== undefined;
  }

  delete(key: K): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  *values(): IterableIterator<V> {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
        continue;
      }
      yield entry.value;
    }
  }

  *entries(): IterableIterator<[K, V]> {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
        continue;
      }
      yield [key, entry.value];
    }
  }

  purgeExpired(): number {
    const now = Date.now();
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
        removed++;
      }
    }
    return removed;
  }

  destroy(): void {
    clearInterval(this.sweepTimer);
    this.store.clear();
    activeStores.delete(this);
  }
}

export class BoundedIdSet {
  private readonly ids = new Set<string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 5000) {
    this.maxEntries = Math.max(10, maxEntries);
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  add(id: string): this {
    if (this.ids.has(id)) {
      // Refresh recency in insertion-order Set.
      this.ids.delete(id);
    } else {
      while (this.ids.size >= this.maxEntries) {
        const oldest = this.ids.values().next().value as string | undefined;
        if (oldest === undefined) break;
        this.ids.delete(oldest);
      }
    }
    this.ids.add(id);
    return this;
  }

  get size(): number {
    return this.ids.size;
  }

  clear(): void {
    this.ids.clear();
  }
}
