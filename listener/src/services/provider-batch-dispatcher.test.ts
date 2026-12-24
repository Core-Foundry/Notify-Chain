import { ProviderBatchDispatcher, BatchProvider } from './provider-batch-dispatcher';
import type { BatchableEvent } from './event-batcher';

const ev = (id: string): BatchableEvent => ({ eventId: id, contractAddress: 'C', eventName: 'task_created' });
const sleep = async () => {};

function provider(over: Partial<BatchProvider> = {}): BatchProvider {
  return { name: 'p', supportsBatch: true, sendBatch: jest.fn(async () => {}), send: jest.fn(async () => {}), ...over };
}

describe('ProviderBatchDispatcher (#1257)', () => {
  it('sends one batch call when maxBatchSize is reached', async () => {
    const p = provider();
    const d = new ProviderBatchDispatcher({ provider: p, enabled: true, maxBatchSize: 3, windowMs: 10_000, sleep });
    for (const id of ['1', '2', '3']) await d.dispatch(ev(id));
    expect(p.sendBatch).toHaveBeenCalledTimes(1);
    expect((p.sendBatch as jest.Mock).mock.calls[0][0].map((e: BatchableEvent) => e.eventId)).toEqual(['1', '2', '3']);
    expect(p.send).not.toHaveBeenCalled();
    await d.flush();
  });

  it('keeps the individual path when batching is disabled', async () => {
    const p = provider();
    const d = new ProviderBatchDispatcher({ provider: p, enabled: false, maxBatchSize: 3, windowMs: 10, sleep });
    await d.dispatch(ev('1'));
    expect(p.send).toHaveBeenCalledTimes(1);
    expect(p.sendBatch).not.toHaveBeenCalled();
  });

  it('keeps the individual path for providers without batch support', async () => {
    const p = provider({ supportsBatch: false });
    const d = new ProviderBatchDispatcher({ provider: p, enabled: true, maxBatchSize: 3, windowMs: 10, sleep });
    expect(d.batchingActive).toBe(false);
    await d.dispatch(ev('1'));
    expect(p.send).toHaveBeenCalledTimes(1);
  });

  it('retries a failed batch then succeeds', async () => {
    const sendBatch = jest.fn().mockRejectedValueOnce(new Error('503')).mockResolvedValue(undefined);
    const p = provider({ sendBatch });
    const d = new ProviderBatchDispatcher({ provider: p, enabled: true, maxBatchSize: 2, windowMs: 10_000, sleep });
    await d.dispatch(ev('1'));
    await d.dispatch(ev('2'));
    expect(sendBatch).toHaveBeenCalledTimes(2);
    expect(d.stats).toMatchObject({ batchesSent: 1, batchRetries: 1, batchFallbacks: 0 });
  });

  it('falls back to individual delivery after retries are exhausted', async () => {
    const sendBatch = jest.fn().mockRejectedValue(new Error('bad'));
    const onFailure = jest.fn();
    const send = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('x'));
    const p = provider({ sendBatch, send });
    const d = new ProviderBatchDispatcher({ provider: p, enabled: true, maxBatchSize: 2, windowMs: 10_000, maxRetries: 1, sleep, onFailure });
    await d.dispatch(ev('1'));
    await d.dispatch(ev('2'));
    expect(sendBatch).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(2);
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ eventId: '2' }), expect.any(Error));
    expect(d.stats).toMatchObject({ batchFallbacks: 1, individualSent: 1, failed: 1 });
  });

  it('flush delivers partial batches', async () => {
    const p = provider();
    const d = new ProviderBatchDispatcher({ provider: p, enabled: true, maxBatchSize: 10, windowMs: 10_000, sleep });
    await d.dispatch(ev('1'));
    await d.flush();
    expect(p.sendBatch).toHaveBeenCalledTimes(1);
  });
});
