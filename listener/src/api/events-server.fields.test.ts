/**
 * Tests for GET /api/events field selection (#1302)
 */
import http from 'http';
import { createEventsServer } from './events-server';
import { eventRegistry } from '../store/event-registry';

jest.mock(
  '@stellar/stellar-sdk',
  () => ({
    rpc: {
      Server: jest.fn().mockImplementation(() => ({
        getHealth: jest.fn(),
        simulateTransaction: jest.fn(),
        getAccount: jest.fn().mockRejectedValue(new Error('not found') as never),
      })),
    },
    Keypair: { random: jest.fn(() => ({ publicKey: () => 'GAXXX' })) },
    Account: jest.fn(),
    Contract: jest.fn(() => ({ call: jest.fn() })),
    TransactionBuilder: jest.fn(() => ({
      addOperation: jest.fn().mockReturnThis(),
      setTimeout: jest.fn().mockReturnThis(),
      build: jest.fn().mockReturnValue({}),
    })),
    BASE_FEE: '100',
    scValToNative: jest.fn(),
  }),
  { virtual: true },
);

jest.mock('../store/event-registry', () => ({
  eventRegistry: {
    getEvents: jest.fn(() => []),
    getEventsByLedgerRange: jest.fn(() => []),
    count: jest.fn(() => 0),
  },
}));

jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() },
  sanitizeUrl: jest.fn((url: string) => url),
}));

const mockRegistry = eventRegistry as jest.Mocked<typeof eventRegistry>;

function makeServer(): http.Server {
  return createEventsServer({
    port: 0,
    stellarRpcUrl: 'http://localhost',
    stellarNetworkPassphrase: 'Test SDF Network ; September 2015',
    contractAddresses: [],
  });
}

function get(server: http.Server, path: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const port = (server.address() as { port: number }).port;
    http
      .get({ hostname: '127.0.0.1', port, path }, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) }));
      })
      .on('error', reject);
  });
}

const SAMPLE = {
  eventId: 'evt-1',
  contractAddress: 'CABC',
  eventName: 'notification_scheduled',
  ledger: 123,
  type: 'notification_scheduled',
  topic: ['t1'],
  value: '{}',
  txHash: 'abc',
  receivedAt: 1000,
  notificationStatus: 'active',
};

describe('GET /api/events field selection', () => {
  let server: http.Server;
  beforeEach((done) => {
    jest.clearAllMocks();
    mockRegistry.getEvents.mockReturnValue([SAMPLE] as any);
    mockRegistry.count.mockReturnValue(1);
    server = makeServer();
    server.listen(0, '127.0.0.1', done);
  });
  afterEach((done) => server.close(done));

  it('returns full events by default', async () => {
    const { status, body } = await get(server, '/api/events');
    expect(status).toBe(200);
    expect(body.data.events[0]).toEqual(SAMPLE);
  });

  it('returns only requested fields', async () => {
    const { status, body } = await get(server, '/api/events?fields=eventId,ledger');
    expect(status).toBe(200);
    expect(body.data.events[0]).toEqual({ eventId: 'evt-1', ledger: 123 });
    expect(body.data.count).toBe(1);
  });

  it('rejects invalid fields', async () => {
    const { status, body } = await get(server, '/api/events?fields=eventId,bogus');
    expect(status).toBe(400);
    expect(body.error.details.invalid).toContain('bogus');
  });

  it('rejects empty fields param', async () => {
    const { status } = await get(server, '/api/events?fields=,,,');
    expect(status).toBe(400);
  });
});
