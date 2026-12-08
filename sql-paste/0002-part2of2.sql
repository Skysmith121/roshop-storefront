-- RoShop StoreFront: 0002_block1.sql part 2 of 2. Run parts in order.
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
