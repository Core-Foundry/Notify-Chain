import {
  announceNetworkChange,
  buildNetworkExplorerUrl,
  NETWORK_CHANGE_EVENT,
  resolveNetworkContext,
} from './networkContext';

describe('resolveNetworkContext', () => {
  it.each([
    ['TESTNET', 'testnet'],
    ['testnet', 'testnet'],
    ['PUBLIC', 'mainnet'],
    ['Mainnet', 'mainnet'],
    ['futurenet', 'futurenet'],
    ['Test SDF Network ; September 2015', 'testnet'],
  ])('maps %s to %s', (input, id) => {
    expect(resolveNetworkContext(input).id).toBe(id);
  });

  it.each([[undefined], [null], [''], ['   '], ['devnet-42']])(
    'falls back to an explicit unknown network for %p',
    (input) => {
      const ctx = resolveNetworkContext(input as string | null | undefined);
      expect(ctx.id).toBe('unknown');
      expect(ctx.label).toBe('Unknown network');
      expect(ctx.explorerBaseUrl).toBeNull();
    },
  );

  it('keeps the raw name of an unrecognised network', () => {
    expect(resolveNetworkContext(' devnet-42 ').rawName).toBe('devnet-42');
  });

  it('uses a different explorer per network', () => {
    const urls = ['testnet', 'mainnet', 'futurenet'].map(
      (n) => resolveNetworkContext(n).explorerBaseUrl,
    );
    expect(new Set(urls).size).toBe(3);
  });
});

describe('buildNetworkExplorerUrl', () => {
  const hash = 'a'.repeat(64);

  it('builds network-specific URLs', () => {
    expect(buildNetworkExplorerUrl(resolveNetworkContext('testnet'), 'tx', hash)).toBe(
      `https://stellar.expert/explorer/testnet/tx/${hash}`,
    );
    expect(buildNetworkExplorerUrl(resolveNetworkContext('mainnet'), 'contract', 'CABC123')).toBe(
      'https://stellar.expert/explorer/public/contract/CABC123',
    );
  });

  it('returns undefined for unknown networks and malformed ids', () => {
    expect(buildNetworkExplorerUrl(resolveNetworkContext('nope'), 'tx', hash)).toBeUndefined();
    expect(buildNetworkExplorerUrl(resolveNetworkContext('testnet'), 'tx', '../evil')).toBeUndefined();
    expect(buildNetworkExplorerUrl(resolveNetworkContext('testnet'), 'tx', undefined)).toBeUndefined();
    expect(buildNetworkExplorerUrl(null, 'tx', hash)).toBeUndefined();
  });
});

describe('announceNetworkChange', () => {
  it('dispatches a window event with the new network', () => {
    const handler = jest.fn();
    window.addEventListener(NETWORK_CHANGE_EVENT, handler);
    announceNetworkChange('mainnet');
    window.removeEventListener(NETWORK_CHANGE_EVENT, handler);
    expect(handler).toHaveBeenCalledTimes(1);
    expect((handler.mock.calls[0][0] as CustomEvent).detail).toEqual({ network: 'mainnet' });
  });
});
