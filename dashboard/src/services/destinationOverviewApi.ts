import type { DestinationOverviewResponse } from '../types/destination';
import { getEventsApiBaseUrl } from '../config/eventsApiUrl';

const BASE_URL = getEventsApiBaseUrl();

export async function fetchNotificationDestinations(): Promise<DestinationOverviewResponse> {
  const response = await fetch(`${BASE_URL}/api/destinations`);
  if (!response.ok) {
    throw new Error(`Failed to fetch notification destinations: ${response.status}`);
  }
  return (await response.json()) as DestinationOverviewResponse;
}

/** Deterministic sample data used when the API is unavailable (dev / offline). */
export function generateMockDestinations(): DestinationOverviewResponse {
  return {
    destinations: [
      {
        id: 'discord-ops',
        kind: 'discord',
        label: 'Ops Alerts',
        contractScopes: ['notify-chain'],
        status: 'active',
      },
      {
        id: 'webhook-ledger',
        kind: 'webhook',
        label: 'Ledger Webhook',
        contractScopes: ['notify-chain', 'treasury'],
        status: 'active',
        detail: 'https://hooks.example.com/notify',
      },
      {
        id: 'email-compliance',
        kind: 'email',
        label: 'Compliance',
        contractScopes: ['treasury'],
        status: 'inactive',
      },
      {
        id: 'console-dev',
        kind: 'console',
        label: null,
        contractScopes: [],
        status: 'unconfigured',
      },
    ],
  };
}
