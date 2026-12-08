-- RoShop StoreFront: 0001_initial.sql part 3 of 3. Run parts in order.
CREATE INDEX premium_requests_buyer_idx ON premium_purchase_requests(buyer_account_id);

CREATE TABLE premium_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  purchase_request_id TEXT NOT NULL REFERENCES premium_purchase_requests(id),
  target_type TEXT NOT NULL CHECK(target_type IN ('account','shop')),
  target_id TEXT NOT NULL,
  duration_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'issued' CHECK(status IN ('issued','redeemed','revoked')),
  expires_at TEXT,
  redeemed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  reporter_account_id TEXT NOT NULL REFERENCES accounts(id),
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK(status IN ('submitted','under_review','actioned','dismissed')),
  internal_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX notifications_account_idx ON notifications(account_id, created_at);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_account_id TEXT REFERENCES accounts(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  result TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX audit_created_idx ON audit_logs(created_at);

CREATE INDEX audit_actor_idx ON audit_logs(actor_account_id);

CREATE TABLE platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by_account_id TEXT REFERENCES accounts(id),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO platform_settings(key, value) VALUES
 ('premium_sales_enabled','false'),
 ('account_premium_enabled','false'),
 ('shop_premium_enabled','false'),
 ('payment_proof_uploads_enabled','false'),
 ('custom_logo_uploads_enabled','false'),
 ('custom_banner_uploads_enabled','false'),
 ('marketplace_enabled','true');
