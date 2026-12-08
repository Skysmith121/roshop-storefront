-- RoShop StoreFront — Block 2 migration (additive; keeps all Block 1 data). Apply AFTER 0002_block1.sql, once only.

-- Orders: duplicate-submission protection, multi-shop checkout grouping, tier snapshot
ALTER TABLE orders ADD COLUMN idempotency_key TEXT;
ALTER TABLE orders ADD COLUMN checkout_group TEXT;
ALTER TABLE orders ADD COLUMN loyalty_tier_snapshot TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS orders_idem_idx ON orders(customer_account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_shop_status_idx ON orders(shop_id, status);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders(customer_account_id, created_at);

-- Shops may require payment proof (only effective while R2 is enabled by the Platform Owner)
ALTER TABLE shops ADD COLUMN proof_required INTEGER NOT NULL DEFAULT 0;

-- Products: moderation flag and future image object key (R2)
ALTER TABLE products ADD COLUMN moderated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN image_key TEXT;

-- Premium shop media can live in R2 once it is enabled; D1 keeps only the object key
ALTER TABLE shop_media ADD COLUMN object_key TEXT;

-- Retryable deletion of orphaned R2 objects
CREATE TABLE IF NOT EXISTS object_cleanup (
  id TEXT PRIMARY KEY,
  bucket TEXT NOT NULL CHECK(bucket IN ('media','proofs')),
  object_key TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Support requests, disputes and appeals
CREATE TABLE IF NOT EXISTS support_requests (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL CHECK(kind IN ('question','dispute','appeal')),
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  order_id TEXT REFERENCES orders(id),
  shop_id TEXT REFERENCES shops(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_review','resolved','closed')),
  staff_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS support_account_idx ON support_requests(account_id, created_at);
CREATE INDEX IF NOT EXISTS support_order_idx ON support_requests(order_id, kind, status);
CREATE INDEX IF NOT EXISTS reports_reporter_idx ON reports(reporter_account_id, created_at);

-- Platform settings: per-duration Premium availability, R2 master switch (OFF)
INSERT OR IGNORE INTO platform_settings(key,value) VALUES
 ('premium_available_1_month','true'),('premium_available_12_months','true'),('premium_available_lifetime','true'),('r2_enabled','false');
