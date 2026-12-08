-- RoShop StoreFront: 0001_initial.sql part 2 of 3. Run parts in order.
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
