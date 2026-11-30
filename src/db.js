const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const seed = require("./products");

let pool;
let ready;

const configured = () => Boolean(process.env.DATABASE_URL);

async function init() {
  const schema = fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Stops two cold-starting instances from creating the tables at the same time.
    await client.query("SELECT pg_advisory_xact_lock(727274)");
    await client.query(schema);
    for (const p of seed) {
      await client.query(
        "INSERT INTO products (id, name, price_cents, image) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING",
        [p.id, p.name, p.price_cents, p.image]
      );
    }
    const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
    if (ADMIN_EMAIL && ADMIN_PASSWORD) {
      await client.query(
        `INSERT INTO users (name, phone, email, password_hash, is_admin) VALUES ('Admin', '-', $1, $2, TRUE)
         ON CONFLICT (email) DO UPDATE SET is_admin = TRUE, password_hash = EXCLUDED.password_hash`,
        [ADMIN_EMAIL.trim().toLowerCase(), await bcrypt.hash(ADMIN_PASSWORD, 10)]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function getPool() {
  if (!configured()) {
    const error = new Error("Ordering is not available yet: the database is not connected.");
    error.status = 503;
    throw error;
  }
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  if (!ready) {
    ready = init().catch((error) => {
      ready = undefined;
      throw error;
    });
  }
  await ready;
  return pool;
}

const query = async (text, values) => (await getPool()).query(text, values);

async function listProducts() {
  if (!configured()) return seed;
  try {
    return (await query("SELECT * FROM products ORDER BY id")).rows;
  } catch (error) {
    // The storefront should still load if the database is briefly down.
    console.error("Falling back to seed products:", error.message);
    return seed;
  }
}

async function createOrder(userId, items) {
  const client = await (await getPool()).connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT id, price_cents FROM products WHERE id = ANY($1) AND available",
      [items.map((i) => i.productId)]
    );
    if (rows.length !== items.length) {
      const error = new Error("Some items are no longer available. Please update your cart.");
      error.status = 409;
      throw error;
    }
    const price = new Map(rows.map((r) => [r.id, r.price_cents]));
    const total = items.reduce((sum, i) => sum + price.get(i.productId) * i.quantity, 0);
    const order = await client.query(
      "INSERT INTO orders (user_id, total_cents) VALUES ($1, $2) RETURNING id",
      [userId, total]
    );
    const orderId = order.rows[0].id;
    for (const i of items) {
      await client.query(
        "INSERT INTO order_items (order_id, product_id, quantity, price_cents) VALUES ($1, $2, $3, $4)",
        [orderId, i.productId, i.quantity, price.get(i.productId)]
      );
    }
    await client.query("COMMIT");
    return orderId;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Orders with their items; pass a userId to limit to one customer.
async function listOrders(userId) {
  const { rows } = await query(
    `SELECT o.id, o.status, o.total_cents, o.created_at, u.name AS customer, u.phone,
            string_agg(p.name || ' x ' || i.quantity, ', ' ORDER BY p.id) AS items
       FROM orders o
       JOIN users u ON u.id = o.user_id
       JOIN order_items i ON i.order_id = o.id
       JOIN products p ON p.id = i.product_id
      ${userId ? "WHERE o.user_id = $1" : ""}
      GROUP BY o.id, u.id
      ORDER BY o.created_at DESC
      LIMIT 100`,
    userId ? [userId] : []
  );
  return rows;
}

const close = async () => {
  if (pool) await pool.end();
  pool = ready = undefined;
};

module.exports = { configured, query, listProducts, createOrder, listOrders, close };
