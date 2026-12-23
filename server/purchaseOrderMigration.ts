import type { Migration } from './migrations';

// A header edit and a receipt edit use the same optimistic version. Receipts
// reference stable line IDs and are never replaced by a full project save.
export const purchaseOrderMigration: Migration = {
  version: 51,
  name: 'purchase-orders',
  up({ db }) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS purchase_orders (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        projectId TEXT NOT NULL,
        number TEXT NOT NULL COLLATE NOCASE,
        details TEXT NOT NULL,
        entries TEXT NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 1,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        createdByUserId TEXT,
        UNIQUE(projectId, number)
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_orders_project ON purchase_orders (projectId, updatedAt DESC);
    `);
  },
};
