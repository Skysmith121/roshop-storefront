-- RoShop StoreFront: 0003_block2.sql part 2 of 2. Run parts in order.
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
