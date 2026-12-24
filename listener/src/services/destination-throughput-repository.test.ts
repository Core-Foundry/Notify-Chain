import * as fs from 'fs';
import * as path from 'path';
import { Database } from '../database/database';
import { ScheduledNotificationRepository } from './scheduled-notification-repository';
import { NotificationStatus, NotificationType } from '../types/scheduled-notification';

describe('Destination throughput repository', () => {
  const dbPath = './data/test-destination-throughput.db';
  let db: Database;
  let repository: ScheduledNotificationRepository;

  beforeEach(async () => {
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    const dbDir = path.dirname(dbPath);
    if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });

    db = new Database(dbPath);
    await db.initialize();
    repository = new ScheduledNotificationRepository(db);
  });

  afterEach(async () => {
    await db.close();
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
  });

  test('reads destination settings and preserves a pending notification while deferring', async () => {
    await db.run(
      `INSERT INTO destinations (
         id, owner_id, provider, display_name, enabled, status,
         settings_json, secrets_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'destination-1',
        'owner-1',
        'webhook',
        'Throttled Webhook',
        1,
        'connected',
        JSON.stringify({
          url: 'https://example.com/hook',
          deliveryLimit: '2',
          deliveryIntervalMs: '1000',
        }),
        '{}',
      ],
    );

    const notificationId = await repository.create({
      payload: { message: 'queued' },
      notificationType: NotificationType.WEBHOOK,
      targetRecipient: 'https://example.com/hook',
      executeAt: new Date(Date.now() - 1000),
    });
    await repository.bindDestinationOwnership(notificationId, 'destination-1', 'owner-1');

    await expect(repository.getDestinationThroughputConfig(notificationId)).resolves.toEqual({
      destinationId: 'destination-1',
      deliveryLimit: 2,
      deliveryIntervalMs: 1000,
    });

    await db.run(
      'UPDATE scheduled_notifications SET status = ? WHERE id = ?',
      [NotificationStatus.PROCESSING, notificationId],
    );
    const resumeAt = new Date(Date.now() + 1000);
    await expect(
      repository.deferForThroughput(
        notificationId,
        resumeAt,
        'Destination throughput limit reached',
      ),
    ).resolves.toBe(true);

    await expect(repository.getById(notificationId)).resolves.toMatchObject({
      status: NotificationStatus.PENDING,
      retryCount: 0,
      nextRetryAt: resumeAt,
    });
  });
});
