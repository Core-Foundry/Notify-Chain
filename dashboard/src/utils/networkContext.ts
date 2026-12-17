/**
 * Dashboard network context (issue #1288).
 *
 * Resolves the configured Stellar network name into a display label and the
 * network-specific block explorer. A name the dashboard does not recognise
 * resolves to an explicit `unknown` context with no explorer, so it is never
 * mistaken for Testnet or Mainnet and never produces a link to the wrong chain.
 */

export type NetworkId = 'testnet' | 'mainnet' | 'futurenet' | 'unknown';

export interface NetworkContext {
  id: NetworkId;
  /** Human readable label, e.g. "Testnet" or "Unknown network". */
  label: string;
  /** The raw configured value (trimmed), when one was provided. */
  rawName: string | null;
  /** Explorer base URL, or null when the network has no known explorer. */
  explorerBaseUrl: string | null;
}

const KNOWN_NETWORKS: Record<Exclude<NetworkId, 'unknown'>, { label: string; explorer: string }> = {
  testnet: { label: 'Testnet', explorer: 'https://stellar.expert/explorer/testnet' },
  mainnet: { label: 'Mainnet', explorer: 'https://stellar.expert/explorer/public' },
  futurenet: { label: 'Futurenet', explorer: 'https://stellar.expert/explorer/futurenet' },
};

const ALIASES: Record<string, Exclude<NetworkId, 'unknown'>> = {
  testnet: 'testnet',
  test: 'testnet',
  'test sdf network ; september 2015': 'testnet',
  mainnet: 'mainnet',
  public: 'mainnet',
  pubnet: 'mainnet',
  'public global stellar network ; september 2015': 'mainnet',
  futurenet: 'futurenet',
  'test sdf future network ; october 2022': 'futurenet',
};

/** Window event used to tell the indicator the active network changed. */
export const NETWORK_CHANGE_EVENT = 'notify-chain:network-change';

export function resolveNetworkContext(name?: string | null): NetworkContext {
  const rawName = typeof name === 'string' && name.trim() !== '' ? name.trim() : null;
  const id = rawName ? ALIASES[rawName.toLowerCase()] : undefined;
  if (!id) {
    return { id: 'unknown', label: 'Unknown network', rawName, explorerBaseUrl: null };
  }
  const known = KNOWN_NETWORKS[id];
  return { id, label: known.label, rawName, explorerBaseUrl: known.explorer };
}

export type ExplorerResource = 'tx' | 'contract' | 'account';

const RESOURCE_ID_PATTERN = /^[A-Za-z0-9]{1,128}$/;

/**
 * Explorer URL for a resource on the given network. Returns undefined when the
 * network is unknown or the identifier is missing/malformed.
 */
export function buildNetworkExplorerUrl(
  network: NetworkContext | null | undefined,
  resource: ExplorerResource,
  id: unknown,
): string | undefined {
  if (!network?.explorerBaseUrl) return undefined;
  if (typeof id !== 'string' || !RESOURCE_ID_PATTERN.test(id.trim())) return undefined;
  return `${network.explorerBaseUrl}/${resource}/${id.trim()}`;
}

/** Notify the dashboard that the active network changed. */
export function announceNetworkChange(name: string | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(NETWORK_CHANGE_EVENT, { detail: { network: name } }));
}
