-- 0007: Premium keys may carry any whole number of months.
-- premium_keys.duration_code had a CHECK allowing only '1_month','12_months','lifetime', and SQLite cannot relax a CHECK in place.
-- There is no data to keep, so the table is simply dropped and recreated with a wider CHECK. Any existing keys are DISCARDED.
-- New durations are stored as '<n>_months' (e.g. '6_months'). premium_purchase_requests is untouched. Run once, after 0005.

DROP TABLE IF EXISTS premium_keys;

CREATE TABLE premium_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'purchase' CHECK(kind IN ('purchase','giveaway')),
  purchase_request_id TEXT REFERENCES premium_purchase_requests(id),
  target_type TEXT CHECK(target_type IS NULL OR target_type IN ('account','shop')),
  target_id TEXT,
  duration_code TEXT NOT NULL CHECK(duration_code IN ('1_month','12_months','lifetime') OR (
    length(duration_code) BETWEEN 8 AND 12
    AND duration_code GLOB '*_months'
    AND substr(duration_code,1,length(duration_code)-7) NOT GLOB '*[^0-9]*'
    AND CAST(substr(duration_code,1,length(duration_code)-7) AS INTEGER) BETWEEN 1 AND 12000
  )),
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
CREATE UNIQUE INDEX premium_keys_one_live_per_request ON premium_keys(purchase_request_id)
  WHERE purchase_request_id IS NOT NULL AND status IN ('issued','redeemed');
CREATE INDEX premium_keys_status_idx ON premium_keys(status, expires_at);
CREATE INDEX premium_keys_recipient_idx ON premium_keys(recipient_account_id);
