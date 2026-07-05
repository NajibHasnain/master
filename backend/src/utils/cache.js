// Minimal in-memory TTL cache. A single Node process backs this API, so a Map
// is sufficient — no need for Redis at this scale, and it keeps the deployment
// footprint (and cost) to a single compute resource.
export class TtlCache {
  constructor({ ttlMs, maxEntries = 200 }) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }

    return entry.value;
  }

  set(key, value) {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      this.store.delete(oldestKey);
    }

    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}
