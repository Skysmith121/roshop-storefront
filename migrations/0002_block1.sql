-- RoShop StoreFront — Block 1 migration.
-- Apply AFTER 0001_initial.sql. Safe to run once; ALTER TABLE statements are not repeatable.

-- Shop branding, settings and Premium suspension
ALTER TABLE shops ADD COLUMN premium_suspended INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shops ADD COLUMN icon TEXT NOT NULL DEFAULT 'store';
ALTER TABLE shops ADD COLUMN accent TEXT NOT NULL DEFAULT '#9cc5ff';
ALTER TABLE shops ADD COLUMN accepting_orders INTEGER NOT NULL DEFAULT 1;
ALTER TABLE shops ADD COLUMN payment_instructions TEXT NOT NULL DEFAULT '';
ALTER TABLE shops ADD COLUMN contact_details TEXT NOT NULL DEFAULT '';

-- Applications: what the applicant sells (collected by the assistant)
ALTER TABLE shop_applications ADD COLUMN products_overview TEXT NOT NULL DEFAULT '';

-- Discounts get a visible label; loyalty tiers get an icon; orders record the breakdown
ALTER TABLE discounts ADD COLUMN label TEXT NOT NULL DEFAULT '';
ALTER TABLE loyalty_tiers ADD COLUMN icon TEXT NOT NULL DEFAULT 'star';
ALTER TABLE orders ADD COLUMN discount_breakdown TEXT NOT NULL DEFAULT '[]';

-- Account-level entitlements (foundation only; Premium Shop is the sold product)
CREATE TABLE IF NOT EXISTS account_entitlements (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  feature TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY(account_id, feature)
);

-- Premium shop media (custom logo / banner), stored as base64 text in D1. No extra infrastructure.
CREATE TABLE IF NOT EXISTS shop_media (
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('logo','banner')),
  mime_type TEXT NOT NULL,
  data_b64 TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(shop_id, kind)
);

-- Rate limiting and progressive cooldowns
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_started INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_cooldowns (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS shops_category_idx ON shops(category, status);
CREATE INDEX IF NOT EXISTS discounts_shop_idx ON discounts(shop_id, active);
CREATE INDEX IF NOT EXISTS loyalty_tiers_shop_idx ON loyalty_tiers(shop_id, position);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id);

-- Settings: Premium Shop and custom media are available; paid sales stay OFF until the owner sets prices and enables them.
UPDATE platform_settings SET value='true' WHERE key IN ('shop_premium_enabled','custom_logo_uploads_enabled','custom_banner_uploads_enabled');
INSERT OR IGNORE INTO platform_settings(key,value) VALUES ('premium_payment_instructions','');
