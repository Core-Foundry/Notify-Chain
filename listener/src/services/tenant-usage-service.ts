/**
 * Tenant usage accounting (issue #1229).
 * Records notification creation and delivery attempts per tenant and
 * provides aggregated usage summaries for authorized callers.
 */
import type { Database } from '../database/database';
import logger from '../utils/logger';

export type TenantUsageEventType = 'notification_created' | 'delivery_attempt';

export interface TenantUsageQuery {
  tenantId: string;
  from?: Date;
  to?: Date;
  bucket?: 'day' | 'month';
}

export interface TenantUsageBucket {
  period: string;
  notificationsCreated: number;
  deliveryAttempts: number;
}

export interface TenantUsageSummary {
  tenantId: string;
  from: string;
  to: string;
  totalNotificationsCreated: number;
  totalDeliveryAttempts: number;
  buckets: TenantUsageBucket[];
}

export class TenantUsageService {
  constructor(private readonly db: Database) {}

  async recordNotificationCreated(params: {
    tenantId: string;
    notificationId?: number | null;
    notificationType?: string | null;
    occurredAt?: Date;
  }): Promise<void> {
    await this.recordEvent('notification_created', params);
  }

  async recordDeliveryAttempt(params: {
    tenantId: string;
    notificationId?: number | null;
    notificationType?: string | null;
    occurredAt?: Date;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.recordEvent('delivery_attempt', params);
  }

  private async recordEvent(
    eventType: TenantUsageEventType,
    params: {
      tenantId: string;
      notificationId?: number | null;
      notificationType?: string | null;
      occurredAt?: Date;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    const tenantId = normalizeTenantId(params.tenantId);
    if (!tenantId) return;

    await this.db.run(
      `INSERT INTO tenant_usage_events (tenant_id, event_type, notification_id, notification_type, occurred_at, metadata)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        eventType,
        params.notificationId ?? null,
        params.notificationType ?? null,
        (params.occurredAt ?? new Date()).toISOString(),
        params.metadata ? JSON.stringify(params.metadata) : null,
      ],
    );
  }

  async getUsageSummary(query: TenantUsageQuery): Promise<TenantUsageSummary> {
    const tenantId = normalizeTenantId(query.tenantId);
    if (!tenantId) {
      throw new Error('tenantId is required');
    }

    const now = new Date();
    const to = query.to ?? now;
    const from = query.from ?? new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new Error('Invalid time range: from must be <= to');
    }

    const bucketExpr = query.bucket === 'month' ? "%Y-%m" : "%Y-%m-%d";
    const rows = await this.db.all<{
      period: string;
      notifications_created: number;
      delivery_attempts: number;
    }>(
      `SELECT
         strftime('${bucketExpr}', occurred_at) AS period,
         SUM(CASE WHEN event_type = 'notification_created' THEN 1 ELSE 0 END) AS notifications_created,
         SUM(CASE WHEN event_type = 'delivery_attempt' THEN 1 ELSE 0 END) AS delivery_attempts
       FROM tenant_usage_events
       WHERE tenant_id = ?
         AND occurred_at >= ?
         AND occurred_at <= ?
       GROUP BY period
       ORDER BY period ASC`,
      [tenantId, from.toISOString(), to.toISOString()],
    );

    const buckets: TenantUsageBucket[] = rows.map((r) => ({
      period: r.period,
      notificationsCreated: Number(r.notifications_created ?? 0),
      deliveryAttempts: Number(r.delivery_attempts ?? 0),
    }));

    const totals = buckets.reduce(
      (acc, b) => {
        acc.totalNotificationsCreated += b.notificationsCreated;
        acc.totalDeliveryAttempts += b.deliveryAttempts;
        return acc;
      },
      { totalNotificationsCreated: 0, totalDeliveryAttempts: 0 },
    );

    logger.info('Tenant usage summary computed', {
      tenantId,
      from: from.toISOString(),
      to: to.toISOString(),
      bucket: query.bucket ?? 'day',
      buckets: buckets.length,
    });

    return {
      tenantId,
      from: from.toISOString(),
      to: to.toISOString(),
      totalNotificationsCreated: totals.totalNotificationsCreated,
      totalDeliveryAttempts: totals.totalDeliveryAttempts,
      buckets,
    };
  }
}

export function normalizeTenantId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function resolveTenantIdFromMetadata(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const m = metadata as Record<string, unknown>;
  return (
    normalizeTenantId(m.tenantId) ??
    normalizeTenantId(m.tenant_id) ??
    normalizeTenantId(m.accountId) ??
    normalizeTenantId(m.account_id) ??
    null
  );
}
