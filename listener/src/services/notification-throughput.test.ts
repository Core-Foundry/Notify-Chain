jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

jest.mock('../utils/request-id', () => ({
  generateRequestId: () => 'test-request-id',
}));

jest.mock('./provider-registry', () => ({
  ProviderRegistry: class {},
  getProviderRegistry: jest.fn(),
}));

jest.mock('./notification-analytics-aggregator', () => ({
  NotificationAnalyticsAggregator: class {},
  getNotificationAnalyticsAggregator: () => ({ record: jest.fn() }),
}));

jest.mock(
  './delivery-window',
  () => ({
    isWithinDeliveryWindow: jest.fn(() => ({ allowed: true })),
    nextDeliveryWindowOpening: jest.fn(),
  }),
  { virtual: true },
);

import { NotificationScheduler } from './notification-scheduler';
import { NotificationType, ScheduledNotification } from '../types/scheduled-notification';

describe('NotificationScheduler destination throughput', () => {
  const fixedNow = new Date('2026-12-21T20:00:00.000Z');
  let clockNow = fixedNow;

  function notification(id: number): ScheduledNotification {
    return {
      id,
      payload: JSON.stringify({ message: `notification-${id}` }),
      notificationType: NotificationType.WEBHOOK,
      targetRecipient: 'https://example.com/hook',
      executeAt: fixedNow,
      createdAt: fixedNow,
      status: 'PROCESSING',
      retryCount: 0,
      maxRetries: 3,
      priority: 1,
      expiresAt: null,
      metadata: null,
      eventId: null,
      contractAddress: null,
      payloadHash: null,
      nextRetryAt: null,
      deduplicationKey: null,
      recurrenceRule: null,
      occurrenceCount: 0,
      lastRunAt: null,
      errorDetails: null,
      processingStartedAt: fixedNow,
      processingCompletedAt: null,
      processorId: 'throughput-test',
      lockExpiresAt: new Date(fixedNow.getTime() + 30_000),
      lastError: null,
      version: 1,
      recoveryState: null,
    } as ScheduledNotification;
  }

  test('queues excess deliveries and resumes after the configured interval', async () => {
    const repository = {
      getDestinationThroughputConfig: jest.fn().mockResolvedValue({
        destinationId: 'destination-1',
        deliveryLimit: 1,
        deliveryIntervalMs: 1000,
      }),
      deferForThroughput: jest.fn().mockResolvedValue(true),
      logExecution: jest.fn().mockResolvedValue(undefined),
      markAsCompleted: jest.fn().mockResolvedValue(undefined),
      markAsFailedOrRetry: jest.fn().mockResolvedValue(undefined),
      markAsExpired: jest.fn().mockResolvedValue(undefined),
    };
    const providerRegistry = {
      has: jest.fn(() => true),
      deliver: jest.fn().mockResolvedValue({
        success: true,
        degradedCapabilities: [],
      }),
    };
    const scheduler = new NotificationScheduler(
      repository as any,
      {
        enabled: true,
        pollIntervalMs: 1000,
        lockTimeoutMs: 30_000,
        processorId: 'throughput-test',
        batchSize: 10,
        concurrency: 1,
        timingBufferMs: 1000,
      },
      null,
      undefined,
      providerRegistry as any,
      undefined,
      () => clockNow,
    );

    await (scheduler as any).processNotification(notification(1), 'request-1');
    await (scheduler as any).processNotification(notification(2), 'request-2');

    expect(providerRegistry.deliver).toHaveBeenCalledTimes(1);
    expect(repository.deferForThroughput).toHaveBeenCalledWith(
      2,
      new Date(fixedNow.getTime() + 1000),
      expect.stringContaining('Destination throughput limit reached'),
      'request-2',
    );
    expect(repository.logExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduledNotificationId: 2,
        status: 'RETRY',
      }),
    );

    clockNow = new Date(fixedNow.getTime() + 1000);
    await (scheduler as any).processNotification(notification(3), 'request-3');

    expect(providerRegistry.deliver).toHaveBeenCalledTimes(2);
    expect(repository.markAsCompleted).toHaveBeenCalledWith(
      3,
      'request-3',
      clockNow,
    );
  });
});
