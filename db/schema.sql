CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  phone         TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_admin      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  image       TEXT NOT NULL,
  available   BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS orders (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  status      TEXT NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'baking', 'ready', 'delivered', 'cancelled')),
  total_cents INTEGER NOT NULL CHECK (total_cents > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_items (
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  quantity    INTEGER NOT NULL CHECK (quantity > 0),
  price_cents INTEGER NOT NULL,
  PRIMARY KEY (order_id, product_id)
);

CREATE INDEX IF NOT EXISTS orders_user_idx ON orders (user_id, created_at DESC);

-- Upgrades for databases created by an earlier version.
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock INTEGER NOT NULL DEFAULT 25 CHECK (stock >= 0);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS login_failures (
  email      TEXT NOT NULL,
  ip         TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_failures_idx ON login_failures (email, ip, created_at);

CREATE OR REPLACE VIEW product_sales AS
  SELECT p.id, p.name,
         coalesce(sum(i.quantity) FILTER (WHERE o.status <> 'cancelled'), 0)::int AS units,
         coalesce(sum(i.quantity * i.price_cents) FILTER (WHERE o.status <> 'cancelled'), 0)::int AS revenue_cents
    FROM products p
    LEFT JOIN order_items i ON i.product_id = p.id
    LEFT JOIN orders o ON o.id = i.order_id
   GROUP BY p.id;

CREATE OR REPLACE VIEW daily_sales AS
  SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
         count(*)::int AS orders,
         sum(total_cents)::int AS revenue_cents
    FROM orders
   WHERE status <> 'cancelled'
   GROUP BY day;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS product_images (
  product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  mime       TEXT NOT NULL,
  data       BYTEA NOT NULL
);

CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY);

-- One time: amounts move from dollar cents to rupee paise (a $6 loaf becomes Rs 60).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migrations WHERE name = 'rupee-prices') THEN
    UPDATE products SET price_cents = price_cents * 10;
    UPDATE order_items SET price_cents = price_cents * 10;
    UPDATE orders SET total_cents = total_cents * 10;
    INSERT INTO migrations (name) VALUES ('rupee-prices');
  END IF;
END $$;
