import { useEffect, useState } from 'react';
import { getStellarNetworkName } from '../config/stellarNetwork';
import {
  NETWORK_CHANGE_EVENT,
  resolveNetworkContext,
  type NetworkContext,
} from '../utils/networkContext';
import { EXTERNAL_LINK_PROPS } from '../utils/explorerLinks';

export interface NetworkContextIndicatorProps {
  /** Overrides the configured network (used by tests and stories). */
  network?: string | null;
}

/**
 * Persistent header badge showing the active Stellar network and a link to the
 * matching explorer (#1288). Unknown networks are labelled explicitly and get
 * no explorer link.
 */
export function NetworkContextIndicator({ network }: NetworkContextIndicatorProps) {
  const [name, setName] = useState<string | null>(() => network ?? getStellarNetworkName());

  useEffect(() => {
    setName(network ?? getStellarNetworkName());
  }, [network]);

  useEffect(() => {
    const handleChange = (event: Event) => {
      const detail = (event as CustomEvent<{ network?: string | null }>).detail;
      setName(detail?.network ?? null);
    };
    window.addEventListener(NETWORK_CHANGE_EVENT, handleChange);
    return () => window.removeEventListener(NETWORK_CHANGE_EVENT, handleChange);
  }, []);

  const context: NetworkContext = resolveNetworkContext(name);

  return (
    <div
      className={`network-context network-context--${context.id}`}
      role="status"
      aria-label={`Active network: ${context.label}`}
      data-network={context.id}
    >
      <span className="network-context__dot" aria-hidden="true" />
      <span className="network-context__label">{context.label}</span>
      {context.id === 'unknown' && context.rawName && (
        <span className="network-context__raw" title={context.rawName}>
          ({context.rawName})
        </span>
      )}
      {context.explorerBaseUrl ? (
        <a
          className="network-context__link"
          href={context.explorerBaseUrl}
          aria-label={`Open ${context.label} explorer`}
          {...EXTERNAL_LINK_PROPS}
        >
          Explorer
        </a>
      ) : (
        <span className="network-context__no-explorer">No explorer available</span>
      )}
    </div>
  );
}
