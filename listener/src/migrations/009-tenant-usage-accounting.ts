/**
 * Migration 009 — Tenant-level notification usage accounting
 *
 * Adds tenant_id to scheduled_notifications and creates tenant_usage_events
 * for tracking notification creation and delivery attempts per tenant.
 */
import * as sqlite3 from 'sqlite3';

function run(db: sqlite3.Database, sql: string, params: unknown[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (error) => (error ? reject(error) : resolve()));
  });
}

function all<T>(db: sqlite3.Database, sql: string, params: unknown[] = []): Promise<T[]> {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows as T[])));
  });
}

async function getColumns(db: sqlite3.Database, table: string): Promise<string[]> {
  const rows = await all<{ name: string }>(db, `PRAGMA table_info(${table})`);
  return rows.map((row) => row.name);
}

const migration = {
  id: '009',
  name: 'tenant-usage-accounting',
  up: async (db: sqlite3.Database) => {
    const cols = await getColumns(db, 'scheduled_notifications');
    if (!cols.includes('tenant_id')) {
      await run(db, 'ALTER TABLE scheduled_notifications ADD COLUMN tenant_id TEXT');
    }

    await run(db, `
      CREATE TABLE IF NOT EXISTS tenant_usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL,
        event_type TEXT NOT NULL CHECK (event_type IN ('notification_created', 'delivery_attempt')),
        notification_id INTEGER,
        notification_type TEXT,
        occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        metadata TEXT
      )
    `);
    await run(db, 'CREATE INDEX IF NOT EXISTS idx_tenant_usage_tenant_time ON tenant_usage_events(tenant_id, occurred_at)');
    await run(db, 'CREATE INDEX IF NOT EXISTS idx_tenant_usage_tenant_type_time ON tenant_usage_events(tenant_id, event_type, occurred_at)');
    await run(db, 'CREATE INDEX IF NOT EXISTS idx_tenant_usage_notification ON tenant_usage_events(notification_id)');
    await run(db, 'CREATE INDEX IF NOT EXISTS idx_scheduled_notifications_tenant_id ON scheduled_notifications(tenant_id)');
  },
  down: async (db: sqlite3.Database) => {
    await run(db, 'DROP INDEX IF EXISTS idx_tenant_usage_tenant_time');
    await run(db, 'DROP INDEX IF EXISTS idx_tenant_usage_tenant_type_time');
    await run(db, 'DROP INDEX IF EXISTS idx_tenant_usage_notification');
    await run(db, 'DROP INDEX IF EXISTS idx_scheduled_notifications_tenant_id');
    await run(db, 'DROP TABLE IF EXISTS tenant_usage_events');
    // SQLite cannot drop columns portably; tenant_id is left in place.
  },
};

export default migration;
