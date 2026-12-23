// Hyper-efficiency cache & single-flight coalescing core (zero deps).
// Keeps Render 512 MB RAM strictly bounded while eliminating duplicate upstream calls.

export function canonicalQueryKey(raw: string): string {
  const tokens = raw
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort();
  return tokens.join(" ");
}

type CacheEntry<T> = {
  value: T;
  bytes: number;
  freshUntil: number;
  staleUntil: number;
};

export class ByteLRU<T> {
  private map = new Map<string, CacheEntry<T>>();
  private totalBytes = 0;
  private refreshing = new Set<string>();

  constructor(
    private readonly maxBytes: number,
    private readonly defaultTtlMs: number,
    private readonly staleTtlMs: number = defaultTtlMs * 4,
  ) {}

  get bytes() {
    return this.totalBytes;
  }
  get size() {
    return this.map.size;
  }

  get(key: string, now = Date.now()): { value: T; stale: boolean } | undefined {
    const entry = this.map.get(key);
    if (!entry) return;
    if (entry.staleUntil <= now) {
      this.delete(key);
      return;
    }
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, entry);
    return { value: entry.value, stale: entry.freshUntil <= now };
  }

  set(key: string, value: T, ttlMs = this.defaultTtlMs, approxBytes?: number) {
    const bytes = approxBytes ?? Math.max(64, JSON.stringify(value)?.length ?? 64);
    if (bytes > this.maxBytes * 0.5) return; // Never let one huge entry evict the whole cache
    this.delete(key);
    while (this.totalBytes + bytes > this.maxBytes && this.map.size > 0) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
    const now = Date.now();
    // ±15% TTL jitter prevents synchronized expiry (thundering herd)
    const jitter = 0.85 + Math.random() * 0.3;
    const fresh = Math.round(ttlMs * jitter);
    const entry: CacheEntry<T> = {
      value,
      bytes,
      freshUntil: now + fresh,
      staleUntil: now + Math.max(fresh, this.staleTtlMs),
    };
    this.map.set(key, entry);
    this.totalBytes += bytes;
  }

  delete(key: string) {
    const entry = this.map.get(key);
    if (!entry) return;
    this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
    this.map.delete(key);
  }

  clear() {
    this.map.clear();
    this.totalBytes = 0;
    this.refreshing.clear();
  }

  // SWR single-writer helper: returns stale immediately and refreshes ONCE in background.
  async swr(
    key: string,
    loader: () => Promise<T>,
    ttlMs = this.defaultTtlMs,
  ): Promise<{ value: T; stale: boolean }> {
    const hit = this.get(key);
    if (hit && !hit.stale) return hit;
    if (hit && hit.stale) {
      if (!this.refreshing.has(key)) {
        this.refreshing.add(key);
        void loader()
          .then((val) => this.set(key, val, ttlMs))
          .catch(() => {})
          .finally(() => this.refreshing.delete(key));
      }
      return hit;
    }
    const fresh = await coalesce("swr:" + key, loader);
    this.set(key, fresh, ttlMs);
    return { value: fresh, stale: false };
  }
}

const inFlight = new Map<string, Promise<unknown>>();

export function coalesce<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = work().finally(() => {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}
