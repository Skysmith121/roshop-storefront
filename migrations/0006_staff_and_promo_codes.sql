-- 0006: Shop staff, shop-specific promo codes and platform-wide promo codes.
-- Purely additive: three new tables for each feature, no existing table is changed.
-- Apply AFTER 0005. Safe to run once; every statement uses IF NOT EXISTS.

/* ---- Shop staff (invited by the shop owner, accepted by the invited account) ---- */
CREATE TABLE IF NOT EXISTS shop_staff (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  status TEXT NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','active','declined','removed')),
  permissions TEXT NOT NULL DEFAULT '[]',          -- JSON array of permission keys, validated by the Worker
  invited_by TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded_at TEXT,
  UNIQUE(shop_id, account_id)
);
CREATE INDEX IF NOT EXISTS shop_staff_account_idx ON shop_staff(account_id, status);
CREATE INDEX IF NOT EXISTS shop_staff_shop_idx ON shop_staff(shop_id, status);

/* ---- Promo codes: scope 'shop' (owned by one shop) or 'platform' (Platform Owner only) ---- */
CREATE TABLE IF NOT EXISTS promo_codes (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK(scope IN ('shop','platform')),
  shop_id TEXT REFERENCES shops(id),
  code TEXT NOT NULL COLLATE NOCASE,
  label TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK(kind IN ('percent','fixed')),
  amount INTEGER NOT NULL CHECK(amount >= 1),
  min_purchase_minor INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT NOT NULL,                          -- UTC 'YYYY-MM-DD HH:MM:SS'
  expires_at TEXT NOT NULL,
  max_redemptions INTEGER,                          -- NULL = no overall limit
  per_customer_limit INTEGER NOT NULL DEFAULT 1,
  all_shops INTEGER NOT NULL DEFAULT 1,             -- platform codes only: 1 = every shop, 0 = the shops listed in promo_code_shops
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK((scope = 'shop' AND shop_id IS NOT NULL) OR (scope = 'platform' AND shop_id IS NULL))
);
-- One namespace for every code (case-insensitive), so a code can never mean two different things.
CREATE UNIQUE INDEX IF NOT EXISTS promo_codes_code_uniq ON promo_codes(code);
CREATE INDEX IF NOT EXISTS promo_codes_shop_idx ON promo_codes(shop_id, active, expires_at);

CREATE TABLE IF NOT EXISTS promo_code_shops (
  promo_id TEXT NOT NULL REFERENCES promo_codes(id),
  shop_id TEXT NOT NULL REFERENCES shops(id),
  PRIMARY KEY (promo_id, shop_id)
);

-- One row per order that used a code. released_at is set when the order is cancelled or rejected, which frees the use.
CREATE TABLE IF NOT EXISTS promo_redemptions (
  id TEXT PRIMARY KEY,
  promo_id TEXT NOT NULL REFERENCES promo_codes(id),
  order_id TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  shop_id TEXT NOT NULL REFERENCES shops(id),
  amount_minor INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at TEXT
);
CREATE INDEX IF NOT EXISTS promo_redemptions_promo_idx ON promo_redemptions(promo_id, released_at);
CREATE INDEX IF NOT EXISTS promo_redemptions_customer_idx ON promo_redemptions(promo_id, account_id, released_at);
