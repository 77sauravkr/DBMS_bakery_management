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
  if (!pool) pool = new Pool({
    // pg already treats "require" as full verification; saying so silences its warning.
    connectionString: process.env.DATABASE_URL.replace("sslmode=require", "sslmode=verify-full"),
    max: 3,
  });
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

const fail = (status, message) => Object.assign(new Error(message), { status });

async function transaction(work) {
  const client = await (await getPool()).connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const createOrder = (userId, items, pickupAt) =>
  transaction(async (client) => {
    const lines = [];
    // A fixed lock order keeps two overlapping orders from deadlocking.
    for (const item of [...items].sort((a, b) => a.productId - b.productId)) {
      // Checking and reducing stock in one statement stops two buyers taking the last loaf.
      const { rows } = await client.query(
        `UPDATE products SET stock = stock - $2
          WHERE id = $1 AND available AND stock >= $2
          RETURNING price_cents`,
        [item.productId, item.quantity]
      );
      if (!rows[0]) throw fail(409, "Some items are sold out or low on stock. Please update your cart.");
      lines.push({ ...item, price: rows[0].price_cents });
    }
    const total = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
    const order = await client.query(
      "INSERT INTO orders (user_id, total_cents, pickup_at) VALUES ($1, $2, $3) RETURNING id",
      [userId, total, pickupAt]
    );
    const orderId = order.rows[0].id;
    for (const l of lines) {
      await client.query(
        "INSERT INTO order_items (order_id, product_id, quantity, price_cents) VALUES ($1, $2, $3, $4)",
        [orderId, l.productId, l.quantity, l.price]
      );
    }
    return orderId;
  });

const restock = (client, orderId) =>
  client.query(
    `UPDATE products p SET stock = p.stock + i.quantity
       FROM order_items i WHERE i.order_id = $1 AND i.product_id = p.id`,
    [orderId]
  );

// Cancelled is final, so stock is returned exactly once.
const setOrderStatus = (orderId, status) =>
  transaction(async (client) => {
    const { rowCount } = await client.query(
      "UPDATE orders SET status = $2 WHERE id = $1 AND status <> 'cancelled'",
      [orderId, status]
    );
    if (!rowCount) throw fail(409, "That order does not exist or is already cancelled.");
    if (status === "cancelled") await restock(client, orderId);
  });

// A customer may cancel only their own order, and only before baking starts.
const cancelOwnOrder = (orderId, userId) =>
  transaction(async (client) => {
    const { rowCount } = await client.query(
      "UPDATE orders SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status = 'pending'",
      [orderId, userId]
    );
    if (!rowCount) throw fail(409, "This order can no longer be cancelled.");
    await restock(client, orderId);
  });

const addProduct = ({ name, priceCents, stock, image }) =>
  query(
    `INSERT INTO products (id, name, price_cents, stock, image)
     SELECT coalesce(max(id), 0) + 1, $1, $2, $3, $4 FROM products`,
    [name, priceCents, stock, image]
  );

// Orders with their items; pass a userId to limit to one customer.
async function listOrders(userId, limit = 100) {
  const { rows } = await query(
    `SELECT o.id, o.status, o.total_cents, o.created_at, o.pickup_at, o.paid, u.name AS customer, u.phone,
            string_agg(p.name || ' x ' || i.quantity, ', ' ORDER BY p.id) AS items
       FROM orders o
       JOIN users u ON u.id = o.user_id
       JOIN order_items i ON i.order_id = o.id
       JOIN products p ON p.id = i.product_id
      ${userId ? "WHERE o.user_id = $1" : ""}
      GROUP BY o.id, u.id
      ORDER BY o.created_at DESC
      LIMIT ${limit === null ? "ALL" : Number(limit)}`,
    userId ? [userId] : []
  );
  return rows;
}

const saveImage = (productId, mime, data) =>
  transaction(async (client) => {
    const { rowCount } = await client.query("UPDATE products SET image = $2 WHERE id = $1", [
      productId,
      `/images/${productId}?v=${Date.now()}`,
    ]);
    if (!rowCount) throw fail(404, "No such product.");
    await client.query(
      `INSERT INTO product_images (product_id, mime, data) VALUES ($1, $2, $3)
       ON CONFLICT (product_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data`,
      [productId, mime, data]
    );
  });

// Sets the new password, ends other sessions and uses up the link, all at once.
const resetPassword = (tokenHash, passwordHash) =>
  transaction(async (client) => {
    const used = await client.query(
      "DELETE FROM password_resets WHERE token_hash = $1 AND created_at > now() - interval '30 minutes' RETURNING user_id",
      [tokenHash]
    );
    if (!used.rows[0]) throw fail(400, "This reset link is invalid or has expired.");
    const id = used.rows[0].user_id;
    const { rows } = await client.query(
      "UPDATE users SET password_hash = $2, session_version = session_version + 1 WHERE id = $1 RETURNING email",
      [id, passwordHash]
    );
    await client.query("DELETE FROM password_resets WHERE user_id = $1", [id]);
    await client.query("DELETE FROM login_failures WHERE email = $1", [rows[0].email]);
  });

const close = async () => {
  if (pool) await pool.end();
  pool = ready = undefined;
};

module.exports = { configured, query, saveImage, resetPassword, listProducts, createOrder, setOrderStatus, cancelOwnOrder, addProduct, listOrders, close };
