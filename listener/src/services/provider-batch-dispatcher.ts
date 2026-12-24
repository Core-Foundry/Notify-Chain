/**
 * Provider-level batch dispatch (#1257).
 *
 * Wraps {@link EventBatcher} so that providers which accept multi-event
 * payloads receive one call per batch, with bounded retries. Providers without
 * batch support (or when batching is disabled) keep the existing per-event
 * path. When a batch exhausts its retries the dispatcher falls back to
 * delivering each event individually so one bad payload cannot drop the rest.
 */
import logger from '../utils/logger';
import { EventBatcher, BatchableEvent, BatchedEventGroup } from './event-batcher';

export interface BatchProvider {
  name: string;
  supportsBatch: boolean;
  sendBatch?: (events: BatchableEvent[]) => Promise<void>;
  send: (event: BatchableEvent) => Promise<void>;
}

export interface ProviderBatchDispatcherOptions {
  provider: BatchProvider;
  enabled: boolean;
  maxBatchSize: number;
  windowMs: number;
  maxRetries?: number;
  retryDelayMs?: number;
  /** Called for events that could not be delivered at all. */
  onFailure?: (event: BatchableEvent, error: unknown) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ProviderBatchStats {
  batchesSent: number;
  batchRetries: number;
  batchFallbacks: number;
  individualSent: number;
  failed: number;
}

export class ProviderBatchDispatcher {
  private readonly batcher?: EventBatcher;
  private readonly opts: Required<Omit<ProviderBatchDispatcherOptions, 'onFailure' | 'now'>> &
    Pick<ProviderBatchDispatcherOptions, 'onFailure' | 'now'>;
  readonly stats: ProviderBatchStats = { batchesSent: 0, batchRetries: 0, batchFallbacks: 0, individualSent: 0, failed: 0 };

  constructor(options: ProviderBatchDispatcherOptions) {
    this.opts = {
      maxRetries: 2,
      retryDelayMs: 200,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...options,
    };
    if (this.batchingActive) {
      this.batcher = new EventBatcher({
        config: { enabled: true, maxBatchSize: options.maxBatchSize, windowMs: options.windowMs } as any,
        onFlush: (batch) => this.deliverBatch(batch),
        now: options.now,
      });
    }
  }

  get batchingActive(): boolean {
    return this.opts.enabled && this.opts.provider.supportsBatch && !!this.opts.provider.sendBatch;
  }

  async dispatch(event: BatchableEvent): Promise<void> {
    if (!this.batcher) return this.deliverOne(event);
    await this.batcher.add(event);
  }

  async flush(): Promise<void> {
    if (this.batcher) await this.batcher.flush();
  }

  private async deliverBatch(batch: BatchedEventGroup): Promise<void> {
    const { provider, maxRetries, retryDelayMs, sleep } = this.opts;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        await provider.sendBatch!(batch.events);
        this.stats.batchesSent++;
        return;
      } catch (error) {
        lastError = error;
        if (attempt < maxRetries) {
          this.stats.batchRetries++;
          await sleep(retryDelayMs * 2 ** attempt);
        }
      }
    }
    this.stats.batchFallbacks++;
    logger.warn('Provider batch failed after retries; delivering individually', {
      provider: provider.name,
      eventIds: batch.eventIds,
      error: lastError,
    });
    for (const event of batch.events) await this.deliverOne(event);
  }

  private async deliverOne(event: BatchableEvent): Promise<void> {
    try {
      await this.opts.provider.send(event);
      this.stats.individualSent++;
    } catch (error) {
      this.stats.failed++;
      this.opts.onFailure?.(event, error);
    }
  }
}
