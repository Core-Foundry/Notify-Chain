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
    getEventsByIds: jest.fn(() => []),
    getEventsByLedgerRange: jest.fn(() => []),
    count: jest.fn(() => 0),
  },
}));

jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

const mockRegistry = eventRegistry as jest.Mocked<typeof eventRegistry>;

function get(server: http.Server, path: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const port = (server.address() as { port: number }).port;
    const req = http.request({ hostname: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('event query routes', () => {
  let server: http.Server;

  beforeEach((done) => {
    jest.clearAllMocks();
    server = createEventsServer({
      port: 0,
      stellarRpcUrl: 'http://localhost',
      stellarNetwork: 'testnet',
      networkIdentifiers: ['mainnet'],
      contractAddresses: [],
    });
    server.listen(0, '127.0.0.1', done);
  });

  afterEach((done) => {
    server.close(() => done());
  });

  it('filters event retrieval by a configured network identifier', async () => {
    mockRegistry.getEvents.mockReturnValue([{ eventId: 'evt-1', network: 'mainnet' } as any]);

    const { status, body } = await get(server, '/api/events?network=mainnet');

    expect(status).toBe(200);
    expect(body.data.network).toBe('mainnet');
    expect(body.data.events[0].network).toBe('mainnet');
    expect(mockRegistry.getEvents).toHaveBeenCalledWith(20, 'mainnet');
  });

  it('rejects an unknown network identifier explicitly', async () => {
    const { status, body } = await get(server, '/api/events?network=devnet');

    expect(status).toBe(400);
    expect(body.error.message).toContain('Unknown network identifier');
    expect(mockRegistry.getEvents).not.toHaveBeenCalled();
  });

  it('returns deduplicated batch results and reports missing identifiers', async () => {
    mockRegistry.getEventsByIds.mockReturnValue([{ eventId: 'evt-1', network: 'testnet' } as any]);

    const { status, body } = await get(
      server,
      '/api/events/batch?ids=evt-1,evt-1,missing&network=testnet',
    );

    expect(status).toBe(200);
    expect(body.data.requestedCount).toBe(2);
    expect(body.data.missingIds).toEqual(['missing']);
    expect(body.data.events.map((event: { eventId: string }) => event.eventId)).toEqual(['evt-1']);
    expect(mockRegistry.getEventsByIds).toHaveBeenCalledWith(
      ['evt-1', 'evt-1', 'missing'],
      'testnet',
    );
  });

  it('rejects batches larger than the configured maximum', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = createEventsServer({
      port: 0,
      stellarRpcUrl: 'http://localhost',
      stellarNetwork: 'testnet',
      maxEventBatchSize: 1,
      contractAddresses: [],
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const { status, body } = await get(server, '/api/events/batch?ids=one,two');

    expect(status).toBe(400);
    expect(body.error.message).toContain('configured maximum');
    expect(mockRegistry.getEventsByIds).not.toHaveBeenCalled();
  });

  it('returns a clear error for unsupported stored metadata versions', async () => {
    mockRegistry.getEvents.mockReturnValue([
      {
        eventId: 'evt-1',
        network: 'testnet',
        metadataVersion: 3,
        rawTxMetadata: {},
      } as any,
    ]);

    const { status, body } = await get(server, '/api/events');

    expect(status).toBe(422);
    expect(body.error.message).toContain('Unsupported event metadata version: 3');
    expect(body.error.details.supportedVersions).toEqual([1, 2]);
  });
});
