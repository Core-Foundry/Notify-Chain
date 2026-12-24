import { ContractMetadataCache } from './contract-metadata-cache';

describe('ContractMetadataCache (#1258)', () => {
  let t = 0;
  const now = () => t;
  beforeEach(() => { t = 1000; });

  it('caches within TTL and tracks hits/misses', async () => {
    const fetcher = jest.fn(async (a: string) => ({ name: a }));
    const c = new ContractMetadataCache({ fetcher, ttlMs: 100, now });
    await c.get('C1');
    await c.get('C1');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(c.getStats()).toMatchObject({ hits: 1, misses: 1, size: 1 });
  });

  it('refetches after TTL expiry', async () => {
    const fetcher = jest.fn(async () => 1);
    const c = new ContractMetadataCache({ fetcher, ttlMs: 100, now });
    await c.get('C1');
    t += 101;
    await c.get('C1');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('supports explicit and global invalidation', async () => {
    const fetcher = jest.fn(async () => 1);
    const c = new ContractMetadataCache({ fetcher, now });
    await c.get('C1');
    await c.get('C2');
    c.invalidate('C1');
    await c.get('C1');
    expect(fetcher).toHaveBeenCalledTimes(3);
    c.invalidate();
    expect(c.getStats()).toMatchObject({ invalidations: 3, size: 0 });
  });

  it('dedupes concurrent misses', async () => {
    const fetcher = jest.fn(async () => 1);
    const c = new ContractMetadataCache({ fetcher, now });
    await Promise.all([c.get('C1'), c.get('C1')]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('evicts oldest past maxEntries', async () => {
    const c = new ContractMetadataCache({ fetcher: async (a: string) => a, maxEntries: 1, now });
    await c.get('C1');
    await c.get('C2');
    expect(c.getStats()).toMatchObject({ evictions: 1, size: 1 });
  });

  it('propagates fetch errors without caching them', async () => {
    const fetcher = jest.fn().mockRejectedValueOnce(new Error('rpc down')).mockResolvedValue(2);
    const c = new ContractMetadataCache({ fetcher, now });
    await expect(c.get('C1')).rejects.toThrow('rpc down');
    await expect(c.get('C1')).resolves.toBe(2);
  });

  it('falls back to source when the cache store throws', async () => {
    const fetcher = jest.fn(async () => 5);
    const c = new ContractMetadataCache({ fetcher, now });
    (c as any).entries.get = () => { throw new Error('corrupt'); };
    await expect(c.get('C1')).resolves.toBe(5);
    expect(c.getStats().fallbacks).toBe(1);
  });
});
