/**
 * Contract metadata cache (#1258).
 *
 * TTL-based in-memory cache for contract metadata (name, spec, decimals, ...)
 * with explicit invalidation and hit/miss/invalidation statistics. Cache
 * failures never break correctness: any internal error falls back to fetching
 * from the source.
 */
import logger from '../utils/logger';

export interface ContractMetadataCacheOptions<T> {
  /** Loads metadata from the authoritative source (RPC, DB, ...). */
  fetcher: (contractAddress: string) => Promise<T>;
  /** Entry lifetime in ms. Default 5 minutes. */
  ttlMs?: number;
  /** Max entries before the oldest is evicted. Default 1000. */
  maxEntries?: number;
  now?: () => number;
}

export interface ContractMetadataCacheStats {
  hits: number;
  misses: number;
  invalidations: number;
  evictions: number;
  fallbacks: number;
  size: number;
}

interface Entry<T> {
  value: T;
  expiresAt: number;
}

export class ContractMetadataCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();
  private readonly fetcher: (addr: string) => Promise<T>;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private stats = { hits: 0, misses: 0, invalidations: 0, evictions: 0, fallbacks: 0 };

  constructor(opts: ContractMetadataCacheOptions<T>) {
    this.fetcher = opts.fetcher;
    this.ttlMs = opts.ttlMs ?? 5 * 60_000;
    this.maxEntries = opts.maxEntries ?? 1000;
    this.now = opts.now ?? Date.now;
  }

  async get(contractAddress: string): Promise<T> {
    let cached: Entry<T> | undefined;
    try {
      cached = this.entries.get(contractAddress);
      if (cached && cached.expiresAt > this.now()) {
        this.stats.hits++;
        return cached.value;
      }
      if (cached) this.entries.delete(contractAddress);
    } catch (error) {
      this.stats.fallbacks++;
      logger.warn('ContractMetadataCache read failed; fetching from source', { contractAddress, error });
      return this.fetcher(contractAddress);
    }

    this.stats.misses++;
    const pending = this.inflight.get(contractAddress);
    if (pending) return pending;

    const p = this.fetcher(contractAddress)
      .then((value) => {
        try {
          this.store(contractAddress, value);
        } catch (error) {
          this.stats.fallbacks++;
          logger.warn('ContractMetadataCache write failed', { contractAddress, error });
        }
        return value;
      })
      .finally(() => this.inflight.delete(contractAddress));
    this.inflight.set(contractAddress, p);
    return p;
  }

  /** Invalidate one contract (e.g. after an upgrade event) or everything. */
  invalidate(contractAddress?: string): void {
    if (contractAddress === undefined) {
      this.stats.invalidations += this.entries.size;
      this.entries.clear();
      return;
    }
    if (this.entries.delete(contractAddress)) this.stats.invalidations++;
  }

  getStats(): ContractMetadataCacheStats {
    return { ...this.stats, size: this.entries.size };
  }

  private store(contractAddress: string, value: T): void {
    if (!this.entries.has(contractAddress) && this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) {
        this.entries.delete(oldest);
        this.stats.evictions++;
      }
    }
    this.entries.set(contractAddress, { value, expiresAt: this.now() + this.ttlMs });
  }
}
