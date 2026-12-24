/**
 * Tests for the event record retrieval abstraction (#1319).
 *
 * Verifies all four acceptance criteria:
 *   1. Active and archived records can be queried through a consistent interface.
 *   2. Record origin is identifiable (origin / archived fields).
 *   3. Archived data remains distinguishable (archived: true + archivedAt present).
 *   4. Retrieval behaviour is tested.
 */

import {
  EventRecordRetrievalService,
  NotificationArchiveEventReader,
  ActiveEventRecordReader,
  ArchivedEventRecordReader,
  EventRecordRetrievalResult,
} from './event-record-retrieval';
import { ProcessedEventRecord } from './event-deduplication-service';
import { ArchivedNotification } from './archive-store';
import { handleEventRecordRequest } from '../api/event-record-api';

const ADDR = 'C' + 'A'.repeat(55);
const EVENT_ID = 'event-001';

function makeActive(): ProcessedEventRecord {
  return {
    eventId: EVENT_ID,
    contractAddress: ADDR,
    fingerprint: `testnet:${ADDR}:${EVENT_ID}`,
    ledgerNumber: 42,
    eventType: 'contract',
    isReorgDuplicate: false,
    reorgDetectionCount: 0,
    notificationSent: true,
    status: 'PROCESSED',
  };
}

function makeArchived(): ArchivedNotification {
  return {
    id: 7,
    originalId: 100,
    payload: '{}',
    notificationType: 'discord',
    targetRecipient: 'user1',
    executeAt: '2026-01-01T00:00:00Z',
    expiresAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    processingCompletedAt: '2026-01-02T00:00:00Z',
    status: 'COMPLETED',
    retryCount: 0,
    lastError: null,
    eventId: EVENT_ID,
    contractAddress: ADDR,
    metadata: null,
    archivedAt: '2026-02-01T00:00:00Z',
  };
}

function makeActiveReader(result: ProcessedEventRecord | null): ActiveEventRecordReader {
  return { getProcessedEvent: jest.fn().mockResolvedValue(result) };
}

function makeArchivedReader(result: ArchivedNotification | null): ArchivedEventRecordReader {
  return { getByEventId: jest.fn().mockResolvedValue(result) };
}

function makeRes() {
  const headers: Record<string, string> = {};
  const res: any = {
    headers,
    status: undefined,
    body: undefined,
    setHeader(k: string, v: string) { headers[k] = v; },
    writeHead(status: number, h?: any) { res.status = status; Object.assign(headers, h || {}); },
    end(body?: string) { res.body = body ? JSON.parse(body) : undefined; },
  };
  return res;
}

describe('EventRecordRetrievalService', () => {

  // ── Acceptance criterion 1: consistent interface across both origins ──────

  it('returns null when both readers return nothing', async () => {
    const svc = new EventRecordRetrievalService({
      activeReader: makeActiveReader(null),
      archivedReader: makeArchivedReader(null),
    });
    const result = await svc.getEventRecord(EVENT_ID, ADDR);
    expect(result).toBeNull();
  });

  it('returns active record when active reader has the event', async () => {
    const svc = new EventRecordRetrievalService({
      activeReader: makeActiveReader(makeActive()),
      archivedReader: makeArchivedReader(makeArchived()),
    });
    const result = await svc.getEventRecord(EVENT_ID, ADDR);
    expect(result).not.toBeNull();
    expect(result!.origin).toBe('active');
  });

  it('returns archived record when active reader returns null', async () => {
    const svc = new EventRecordRetrievalService({
      activeReader: makeActiveReader(null),
      archivedReader: makeArchivedReader(makeArchived()),
    });
    const result = await svc.getEventRecord(EVENT_ID, ADDR);
    expect(result).not.toBeNull();
    expect(result!.origin).toBe('archived');
  });

  it('returns null when no readers are configured', async () => {
    const svc = new EventRecordRetrievalService({});
    expect(await svc.getEventRecord(EVENT_ID, ADDR)).toBeNull();
  });

  it('returns null when only the active reader is configured and finds nothing', async () => {
    const svc = new EventRecordRetrievalService({ activeReader: makeActiveReader(null) });
    expect(await svc.getEventRecord(EVENT_ID, ADDR)).toBeNull();
  });

  // ── Acceptance criterion 2: record origin is identifiable ─────────────────

  it('active result carries origin:active and archived:false', async () => {
    const svc = new EventRecordRetrievalService({ activeReader: makeActiveReader(makeActive()) });
    const result = (await svc.getEventRecord(EVENT_ID, ADDR))!;
    expect(result.origin).toBe('active');
    expect(result.archived).toBe(false);
    // TypeScript narrows: active branch has ProcessedEventRecord fields
    expect((result as Extract<typeof result, { origin: 'active' }>).record.status).toBe('PROCESSED');
  });

  it('archived result carries origin:archived and archived:true', async () => {
    const svc = new EventRecordRetrievalService({
      activeReader: makeActiveReader(null),
      archivedReader: makeArchivedReader(makeArchived()),
    });
    const result = (await svc.getEventRecord(EVENT_ID, ADDR))!;
    expect(result.origin).toBe('archived');
    expect(result.archived).toBe(true);
  });

  // ── Acceptance criterion 3: archived data remains distinguishable ──────────

  it('archived result carries archivedAt and the archived record shape', async () => {
    const archived = makeArchived();
    const svc = new EventRecordRetrievalService({
      activeReader: makeActiveReader(null),
      archivedReader: makeArchivedReader(archived),
    });
    const result = (await svc.getEventRecord(EVENT_ID, ADDR))! as Extract<
      EventRecordRetrievalResult,
      { origin: 'archived' }
    >;
    expect(result.archivedAt).toBe('2026-02-01T00:00:00Z');
    expect(result.record.originalId).toBe(100);
    expect(result.record.eventId).toBe(EVENT_ID);
    // The archived record does NOT have ProcessedEventRecord-only fields
    expect((result.record as any).fingerprint).toBeUndefined();
  });

  it('active result does NOT carry archivedAt', async () => {
    const svc = new EventRecordRetrievalService({ activeReader: makeActiveReader(makeActive()) });
    const result = await svc.getEventRecord(EVENT_ID, ADDR);
    expect((result as any).archivedAt).toBeUndefined();
  });

  // ── Acceptance criterion 4: retrieval behaviour ───────────────────────────

  it('queries active before archived', async () => {
    const activeReader = makeActiveReader(makeActive());
    const archivedReader = makeArchivedReader(makeArchived());
    const svc = new EventRecordRetrievalService({ activeReader, archivedReader });
    await svc.getEventRecord(EVENT_ID, ADDR);
    expect(activeReader.getProcessedEvent).toHaveBeenCalledWith(EVENT_ID, ADDR);
    expect(archivedReader.getByEventId).not.toHaveBeenCalled();
  });

  it('queries archived when active returns null', async () => {
    const activeReader = makeActiveReader(null);
    const archivedReader = makeArchivedReader(makeArchived());
    const svc = new EventRecordRetrievalService({ activeReader, archivedReader });
    await svc.getEventRecord(EVENT_ID, ADDR);
    expect(archivedReader.getByEventId).toHaveBeenCalledWith(EVENT_ID, ADDR);
  });

  it('falls back to archive when active reader throws', async () => {
    const activeReader: ActiveEventRecordReader = {
      getProcessedEvent: jest.fn().mockRejectedValue(new Error('DB error')),
    };
    const archivedReader = makeArchivedReader(makeArchived());
    const svc = new EventRecordRetrievalService({ activeReader, archivedReader });
    const result = await svc.getEventRecord(EVENT_ID, ADDR);
    expect(result?.origin).toBe('archived');
  });

  it('returns null when archive reader throws', async () => {
    const archivedReader: ArchivedEventRecordReader = {
      getByEventId: jest.fn().mockRejectedValue(new Error('archive error')),
    };
    const svc = new EventRecordRetrievalService({
      activeReader: makeActiveReader(null),
      archivedReader,
    });
    expect(await svc.getEventRecord(EVENT_ID, ADDR)).toBeNull();
  });
});

describe('NotificationArchiveEventReader', () => {
  it('returns null when the store has no matching event', async () => {
    const store = { getByEventId: jest.fn().mockResolvedValue(null) } as any;
    const reader = new NotificationArchiveEventReader(store);
    expect(await reader.getByEventId(EVENT_ID, ADDR)).toBeNull();
  });

  it('returns the archived record when the event id matches', async () => {
    const archived = makeArchived();
    const store = { getByEventId: jest.fn().mockResolvedValue(archived) } as any;
    const reader = new NotificationArchiveEventReader(store);
    expect(await reader.getByEventId(EVENT_ID, ADDR)).toEqual(archived);
  });

  it('filters out a row whose contractAddress does not match', async () => {
    const archived = { ...makeArchived(), contractAddress: 'C' + 'B'.repeat(55) };
    const store = { getByEventId: jest.fn().mockResolvedValue(archived) } as any;
    const reader = new NotificationArchiveEventReader(store);
    expect(await reader.getByEventId(EVENT_ID, ADDR)).toBeNull();
  });

  it('allows the record when no contractAddress filter is supplied', async () => {
    const archived = makeArchived();
    const store = { getByEventId: jest.fn().mockResolvedValue(archived) } as any;
    const reader = new NotificationArchiveEventReader(store);
    expect(await reader.getByEventId(EVENT_ID)).toEqual(archived);
  });
});

describe('handleEventRecordRequest — HTTP handler', () => {
  const meta = { requestId: 'r1', correlationId: 'c1', startTime: Date.now() };
  const url = (path: string) => new URL(`http://x${path}`);

  it('returns false for non-matching paths', async () => {
    const res = makeRes();
    expect(
      await handleEventRecordRequest({ method: 'GET' } as any, res, url('/api/events'), {}, meta),
    ).toBe(false);
    expect(res.status).toBeUndefined();
  });

  it('returns 405 for non-GET methods', async () => {
    const res = makeRes();
    await handleEventRecordRequest({ method: 'POST' } as any, res, url(`/api/events/records/${EVENT_ID}?contractAddress=${ADDR}`), {}, meta);
    expect(res.status).toBe(405);
    expect(res.headers.Allow).toBe('GET');
  });

  it('returns 400 when contractAddress is missing', async () => {
    const res = makeRes();
    await handleEventRecordRequest({ method: 'GET' } as any, res, url(`/api/events/records/${EVENT_ID}`), {}, meta);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 when contractAddress is not a valid Stellar address', async () => {
    const res = makeRes();
    await handleEventRecordRequest({ method: 'GET' } as any, res, url(`/api/events/records/${EVENT_ID}?contractAddress=not-valid`), {}, meta);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 503 when the retrieval service is not configured', async () => {
    const res = makeRes();
    await handleEventRecordRequest({ method: 'GET' } as any, res, url(`/api/events/records/${EVENT_ID}?contractAddress=${ADDR}`), { retrieval: null }, meta);
    expect(res.status).toBe(503);
  });

  it('returns 404 when the record is not found', async () => {
    const svc = new EventRecordRetrievalService({
      activeReader: makeActiveReader(null),
      archivedReader: makeArchivedReader(null),
    });
    const res = makeRes();
    await handleEventRecordRequest({ method: 'GET' } as any, res, url(`/api/events/records/${EVENT_ID}?contractAddress=${ADDR}`), { retrieval: svc }, meta);
    expect(res.status).toBe(404);
  });

  it('returns 200 with origin:active for an active record', async () => {
    const svc = new EventRecordRetrievalService({ activeReader: makeActiveReader(makeActive()) });
    const res = makeRes();
    await handleEventRecordRequest({ method: 'GET' } as any, res, url(`/api/events/records/${EVENT_ID}?contractAddress=${ADDR}`), { retrieval: svc }, meta);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.origin).toBe('active');
    expect(res.body.data.archived).toBe(false);
  });

  it('returns 200 with origin:archived and archivedAt for an archived record', async () => {
    const svc = new EventRecordRetrievalService({
      activeReader: makeActiveReader(null),
      archivedReader: makeArchivedReader(makeArchived()),
    });
    const res = makeRes();
    await handleEventRecordRequest({ method: 'GET' } as any, res, url(`/api/events/records/${EVENT_ID}?contractAddress=${ADDR}`), { retrieval: svc }, meta);
    expect(res.status).toBe(200);
    expect(res.body.data.origin).toBe('archived');
    expect(res.body.data.archived).toBe(true);
    expect(res.body.data.archivedAt).toBe('2026-02-01T00:00:00Z');
  });
});
