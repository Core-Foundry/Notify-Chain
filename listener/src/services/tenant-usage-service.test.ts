import { Database } from '../database/database';
import { TenantUsageService } from '../services/tenant-usage-service';

describe('TenantUsageService', () => {
  let db: Database;
  let service: TenantUsageService;

  beforeEach(async () => {
    db = new Database(':memory:');
    await db.initialize();
    // Ensure migration artifacts exist for in-memory DB (schema.sql may not include new table yet).
    await db.exec(`
      CREATE TABLE IF NOT EXISTS tenant_usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        notification_id INTEGER,
        notification_type TEXT,
        occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        metadata TEXT
      );
    `);
    service = new TenantUsageService(db);
  });

  afterEach(async () => {
    await db.close();
  });

  it('records and summarizes usage per tenant and period', async () => {
    await service.recordNotificationCreated({ tenantId: 't1', notificationId: 1, notificationType: 'webhook', occurredAt: new Date('2026-01-01T10:00:00Z') });
    await service.recordNotificationCreated({ tenantId: 't1', notificationId: 2, notificationType: 'webhook', occurredAt: new Date('2026-01-01T11:00:00Z') });
    await service.recordDeliveryAttempt({ tenantId: 't1', notificationId: 1, notificationType: 'webhook', occurredAt: new Date('2026-01-01T10:05:00Z') });
    await service.recordDeliveryAttempt({ tenantId: 't1', notificationId: 2, notificationType: 'webhook', occurredAt: new Date('2026-01-02T11:05:00Z') });
    await service.recordNotificationCreated({ tenantId: 't2', notificationId: 3, notificationType: 'webhook', occurredAt: new Date('2026-01-01T12:00:00Z') });

    const summary = await service.getUsageSummary({
      tenantId: 't1',
      from: new Date('2026-01-01T00:00:00Z'),
      to: new Date('2026-01-03T00:00:00Z'),
      bucket: 'day',
    });

    expect(summary.tenantId).toBe('t1');
    expect(summary.totalNotificationsCreated).toBe(2);
    expect(summary.totalDeliveryAttempts).toBe(2);
    expect(summary.buckets).toEqual([
      { period: '2026-01-01', notificationsCreated: 2, deliveryAttempts: 1 },
      { period: '2026-01-02', notificationsCreated: 0, deliveryAttempts: 1 },
    ]);
  });

  it('does not leak other tenants usage', async () => {
    await service.recordNotificationCreated({ tenantId: 'a', notificationId: 1, notificationType: 'webhook', occurredAt: new Date('2026-01-01T00:00:00Z') });
    await service.recordNotificationCreated({ tenantId: 'b', notificationId: 2, notificationType: 'webhook', occurredAt: new Date('2026-01-01T00:00:00Z') });

    const summaryA = await service.getUsageSummary({ tenantId: 'a', from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-01-02T00:00:00Z') });
    const summaryB = await service.getUsageSummary({ tenantId: 'b', from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-01-02T00:00:00Z') });

    expect(summaryA.totalNotificationsCreated).toBe(1);
    expect(summaryB.totalNotificationsCreated).toBe(1);
  });

  it('rejects missing tenantId', async () => {
    await expect(service.getUsageSummary({ tenantId: '  ' as any })).rejects.toThrow('tenantId is required');
  });
});
