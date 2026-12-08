-- 0005: Premium key lifecycle (48h expiry, giveaway keys, recipient binding) and inbox delivery.
-- Apply AFTER 0004. Run once: the ALTER TABLE statements are not repeatable.

-- premium_keys is rebuilt because SQLite cannot relax NOT NULL / CHECK constraints in place:
-- giveaway keys have no purchase request or target shop, and 'expired' is a new status.
CREATE TABLE premium_keys_new (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'purchase' CHECK(kind IN ('purchase','giveaway')),
  purchase_request_id TEXT REFERENCES premium_purchase_requests(id),
  target_type TEXT CHECK(target_type IS NULL OR target_type IN ('account','shop')),
  target_id TEXT,
  duration_code TEXT NOT NULL CHECK(duration_code IN ('1_month','12_months','lifetime')),
  status TEXT NOT NULL DEFAULT 'issued' CHECK(status IN ('issued','redeemed','expired','revoked')),
  recipient_account_id TEXT REFERENCES accounts(id),
  transferable INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL DEFAULT '',
  issued_by TEXT REFERENCES accounts(id),
  expires_at TEXT,
  redeemed_at TEXT,
  redeemed_by TEXT REFERENCES accounts(id),
  redeemed_shop_id TEXT,
  claim_token TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Existing keys become account-bound purchase keys. Unused keys that never had an expiry get the
-- standard 48 hours, counted from this migration, so nothing already issued is cut off unfairly.
INSERT INTO premium_keys_new(id,key_hash,kind,purchase_request_id,target_type,target_id,duration_code,status,recipient_account_id,expires_at,redeemed_at,created_at)
SELECT k.id,k.key_hash,'purchase',k.purchase_request_id,k.target_type,k.target_id,k.duration_code,k.status,
       (SELECT p.buyer_account_id FROM premium_purchase_requests p WHERE p.id=k.purchase_request_id),
       CASE WHEN k.status='issued' AND k.expires_at IS NULL THEN datetime('now','+48 hours') ELSE k.expires_at END,
       k.redeemed_at,k.created_at
FROM premium_keys k;

DROP TABLE premium_keys;
ALTER TABLE premium_keys_new RENAME TO premium_keys;

-- One live (unused or redeemed) key per purchase request: the database itself blocks duplicate issuance.
CREATE UNIQUE INDEX premium_keys_one_live_per_request ON premium_keys(purchase_request_id)
  WHERE purchase_request_id IS NOT NULL AND status IN ('issued','redeemed');
CREATE INDEX premium_keys_status_idx ON premium_keys(status, expires_at);
CREATE INDEX premium_keys_recipient_idx ON premium_keys(recipient_account_id);

-- Inbox: a notification can point at the record it is about (here, a Premium key).
ALTER TABLE notifications ADD COLUMN kind TEXT NOT NULL DEFAULT 'general';
ALTER TABLE notifications ADD COLUMN ref_id TEXT;
CREATE UNIQUE INDEX notifications_premium_key_uniq ON notifications(ref_id) WHERE kind='premium_key';
