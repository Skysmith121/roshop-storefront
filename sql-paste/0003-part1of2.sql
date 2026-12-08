-- RoShop StoreFront: 0003_block2.sql part 1 of 2. Run parts in order.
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
