/**
 * Bounded revision-aware LRU cache + in-flight request deduplicator for derived Daybit summaries.
 * Cached entries are strictly rebuildable derived data, never an alternative source of truth.
 */
export class BoundedDerivedCache<T> {
  private readonly maxEntries: number
  private readonly map = new Map<string, T>()

  constructor(maxEntries = 180) {
    this.maxEntries = Math.max(16, maxEntries)
  }

  has(key: string): boolean {
    return this.map.has(key)
  }

  get(key: string): T | undefined {
    if (!this.map.has(key)) return undefined
    const val = this.map.get(key)!
    // Refresh LRU order
    this.map.delete(key)
    this.map.set(key, val)
    return val
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      this.map.delete(key)
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey)
      }
    }
    this.map.set(key, value)
  }

  invalidatePrefix(prefix: string): void {
    for (const key of this.map.keys()) {
      if (key.startsWith(prefix)) {
        this.map.delete(key)
      }
    }
  }

  clear(): void {
    this.map.clear()
  }

  keys(): string[] {
    return Array.from(this.map.keys())
  }

  get size(): number {
    return this.map.size
  }
}

export class InFlightDeduplicator<T> {
  private readonly pending = new Map<string, Promise<T>>()

  run(key: string, factory: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key)
    if (existing) return existing
    const p = factory().finally(() => {
      if (this.pending.get(key) === p) {
        this.pending.delete(key)
      }
    })
    this.pending.set(key, p)
    return p
  }
}
