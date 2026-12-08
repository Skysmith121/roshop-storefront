PRAGMA foreign_keys = ON;

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  recovery_pin_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','shop_owner','platform_owner')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','closed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX sessions_account_idx ON sessions(account_id);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE profiles (
  uid TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK(entity_type IN ('account','shop')),
  entity_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK(visibility IN ('public','private','hidden')),
  verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(entity_type, entity_id)
);
CREATE INDEX profiles_entity_idx ON profiles(entity_type, entity_id);

CREATE TABLE shops (
  id TEXT PRIMARY KEY,
  owner_account_id TEXT NOT NULL REFERENCES accounts(id),
  uid TEXT NOT NULL UNIQUE REFERENCES profiles(uid),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Other',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','suspended','rejected')),
  premium_until TEXT,
  premium_lifetime INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX shops_owner_idx ON shops(owner_account_id);
CREATE INDEX shops_status_idx ON shops(status);

CREATE TABLE shop_applications (
  id TEXT PRIMARY KEY,
  applicant_account_id TEXT NOT NULL REFERENCES accounts(id),
  shop_name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  contact_details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending_approval'
    CHECK(status IN ('pending_approval','under_review','requires_changes','approved','rejected','withdrawn')),
  tracking_ref TEXT NOT NULL UNIQUE,
  reviewer_account_id TEXT REFERENCES accounts(id),
  review_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX applications_owner_idx ON shop_applications(applicant_account_id);
CREATE INDEX applications_status_idx ON shop_applications(status);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_minor INTEGER NOT NULL CHECK(price_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'PHP',
  stock INTEGER,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX products_shop_idx ON products(shop_id);

CREATE TABLE discounts (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('percent','fixed')),
  amount INTEGER NOT NULL CHECK(amount > 0),
  min_purchase_minor INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE loyalty_tiers (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  threshold_orders INTEGER NOT NULL DEFAULT 0,
  threshold_spend_minor INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#64748b',
  benefit_percent INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE shop_loyalty_settings (
  shop_id TEXT PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  progression_mode TEXT NOT NULL DEFAULT 'orders' CHECK(progression_mode IN ('orders','spending','both'))
);
CREATE TABLE customer_loyalty (
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  customer_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  completed_orders INTEGER NOT NULL DEFAULT 0,
  cumulative_spend_minor INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(shop_id, customer_account_id)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  customer_account_id TEXT NOT NULL REFERENCES accounts(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','awaiting_payment','payment_review','processing','completed','cancelled','rejected','refunded')),
  subtotal_minor INTEGER NOT NULL,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'PHP',
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK(payment_status IN ('unpaid','submitted','approved','rejected','refunded')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);
CREATE INDEX orders_shop_idx ON orders(shop_id, created_at);
CREATE INDEX orders_customer_idx ON orders(customer_account_id, created_at);
CREATE INDEX orders_status_idx ON orders(status);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id),
  product_name_snapshot TEXT NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  line_total_minor INTEGER NOT NULL
);

CREATE TABLE payment_proofs (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  uploaded_by_account_id TEXT NOT NULL REFERENCES accounts(id),
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  deletion_status TEXT NOT NULL DEFAULT 'active'
    CHECK(deletion_status IN ('active','pending_deletion','deleted','failed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT
);
CREATE INDEX payment_proofs_order_idx ON payment_proofs(order_id);

CREATE TABLE proof_deletion_jobs (
  id TEXT PRIMARY KEY,
  proof_id TEXT NOT NULL UNIQUE REFERENCES payment_proofs(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE premium_purchase_requests (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  buyer_account_id TEXT NOT NULL REFERENCES accounts(id),
  target_type TEXT NOT NULL CHECK(target_type IN ('account','shop')),
  target_id TEXT NOT NULL,
  duration_code TEXT NOT NULL CHECK(duration_code IN ('1_month','12_months','lifetime')),
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'PHP',
  payment_method TEXT NOT NULL,
  transaction_reference TEXT NOT NULL DEFAULT '',
  proof_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','under_review','approved','rejected')),
  reviewer_account_id TEXT REFERENCES accounts(id),
  review_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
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
