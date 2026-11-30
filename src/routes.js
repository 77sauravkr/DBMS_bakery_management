const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("./db");

const router = express.Router();
const STATUSES = ["pending", "baking", "ready", "delivered", "cancelled"];
const IMAGES = [1, 2, 3, 4, 5, 6].map((n) => `/img/favorite-bread-${n}.png`);
const MAX_FAILURES = 5;

const toCents = (value) => {
  const cents = Math.round(Number(value) * 100);
  return cents > 0 && cents <= 1000000 ? cents : null;
};
const toStock = (value) => {
  const stock = Number(value);
  return value !== "" && Number.isInteger(stock) && stock >= 0 && stock <= 10000 ? stock : null;
};
// The picker sends local bakery time without a zone, so read it as India time.
const toPickup = (value) => {
  if (!value) return null;
  const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? new Date(`${value}:00+05:30`) : null;
  const ahead = date ? date.getTime() - Date.now() : NaN;
  return ahead > 0 && ahead <= 14 * 24 * 60 * 60 * 1000 ? date : undefined;
};

const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const clean = (value) => (typeof value === "string" ? value.trim() : "");

const requireLogin = (req, res, next) => {
  if (req.session.user) return next();
  if (req.path.startsWith("/api/")) return res.status(401).json({ message: "Please log in to order." });
  res.redirect("/login");
};

// Checked against the database so a removed admin loses access immediately.
const requireAdmin = wrap(async (req, res, next) => {
  if (!req.session.user) return res.redirect("/login");
  const { rows } = await db.query("SELECT is_admin FROM users WHERE id = $1", [req.session.user.id]);
  if (rows[0]?.is_admin) return next();
  res.status(403).render("message", { title: "Not allowed", text: "This page is for the bakery staff." });
});

const signIn = (req, user) => {
  req.session.user = { id: user.id, name: user.name, isAdmin: user.is_admin };
};

router.get("/", wrap(async (req, res) => {
  res.render("index", { products: await db.listProducts() });
}));

router.get("/cart", wrap(async (req, res) => {
  res.render("cart");
}));

router.get("/api/products", wrap(async (req, res) => {
  res.json(await db.listProducts());
}));

router.get("/login", (req, res) => {
  if (req.session.user) return res.redirect("/");
  res.render("login", { error: null });
});

router.post("/login", wrap(async (req, res) => {
  const email = clean(req.body.email).toLowerCase();
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const key = [email.slice(0, 200), req.ip || ""];
  const recent = await db.query(
    "SELECT count(*)::int AS n FROM login_failures WHERE email = $1 AND ip = $2 AND created_at > now() - interval '15 minutes'",
    key
  );
  if (recent.rows[0].n >= MAX_FAILURES) {
    return res.status(429).render("login", { error: "Too many attempts. Try again in 15 minutes." });
  }
  const { rows } = await db.query("SELECT * FROM users WHERE email = $1", [email]);
  if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash))) {
    await db.query("DELETE FROM login_failures WHERE created_at < now() - interval '1 day'");
    await db.query("INSERT INTO login_failures (email, ip) VALUES ($1, $2)", key);
    return res.status(401).render("login", { error: "Invalid email or password" });
  }
  await db.query("DELETE FROM login_failures WHERE email = $1 AND ip = $2", key);
  signIn(req, rows[0]);
  res.redirect(rows[0].is_admin ? "/admin" : "/");
}));

router.post("/register", wrap(async (req, res) => {
  const name = clean(req.body.name);
  const phone = clean(req.body.phoneno);
  const email = clean(req.body.email).toLowerCase();
  const password = typeof req.body.password === "string" ? req.body.password : "";

  let problem;
  if (!name || name.length > 80) problem = "Enter your name.";
  else if (!/^\+?\d{10,15}$/.test(phone)) problem = "Enter a phone number with 10 to 15 digits.";
  else if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 200) problem = "Enter a valid email.";
  else if (password.length < 8 || Buffer.byteLength(password) > 72) problem = "Password must be 8 to 72 characters.";
  if (problem) return res.status(400).json({ message: problem });

  const { rows } = await db.query(
    `INSERT INTO users (name, phone, email, password_hash) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING RETURNING id, name, is_admin`,
    [name, phone, email, await bcrypt.hash(password, 10)]
  );
  if (!rows[0]) return res.status(409).json({ message: "An account with this email already exists." });
  signIn(req, rows[0]);
  res.status(201).json({ message: "Registered" });
}));

router.post("/logout", (req, res) => {
  req.session = null;
  res.redirect("/");
});

router.post("/api/orders", requireLogin, wrap(async (req, res) => {
  const items = req.body.items;
  const valid =
    Array.isArray(items) &&
    items.length > 0 &&
    items.length <= 50 &&
    items.every((i) => i && Number.isInteger(i.productId) && Number.isInteger(i.quantity) && i.quantity >= 1 && i.quantity <= 50) &&
    new Set(items.map((i) => i.productId)).size === items.length;
  if (!valid) return res.status(400).json({ message: "Your cart is empty or invalid." });
  const pickupAt = toPickup(req.body.pickupAt);
  if (pickupAt === undefined) return res.status(400).json({ message: "Pick a time within the next 14 days." });
  res.status(201).json({ orderId: await db.createOrder(req.session.user.id, items, pickupAt) });
}));

router.post("/orders/:id/cancel", requireLogin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.sendStatus(400);
  await db.cancelOwnOrder(id, req.session.user.id);
  res.redirect("/orders");
}));

router.get("/orders", requireLogin, wrap(async (req, res) => {
  res.render("orders", { orders: await db.listOrders(req.session.user.id) });
}));

router.get("/admin", requireAdmin, wrap(async (req, res) => {
  const stats = await db.query(
    `SELECT count(*) AS orders,
            count(*) FILTER (WHERE status IN ('pending', 'baking')) AS open,
            coalesce(sum(total_cents) FILTER (WHERE status <> 'cancelled'), 0) AS revenue,
            (SELECT count(*) FROM users WHERE NOT is_admin) AS customers
       FROM orders`
  );
  const best = await db.query("SELECT * FROM product_sales WHERE units > 0 ORDER BY units DESC, name LIMIT 5");
  const daily = await db.query(
    `SELECT to_char(day, 'DD Mon') AS label, orders, revenue_cents FROM daily_sales
      WHERE day > (now() AT TIME ZONE 'Asia/Kolkata')::date - 7 ORDER BY day DESC`
  );
  res.render("admin", {
    stats: stats.rows[0],
    best: best.rows,
    daily: daily.rows,
    images: IMAGES,
    orders: await db.listOrders(),
    products: await db.listProducts(),
    statuses: STATUSES,
  });
}));

router.post("/admin/orders/:id", requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !STATUSES.includes(req.body.status)) return res.sendStatus(400);
  await db.setOrderStatus(id, req.body.status);
  res.redirect("/admin");
}));

router.post("/admin/products", requireAdmin, wrap(async (req, res) => {
  const name = clean(req.body.name);
  const priceCents = toCents(req.body.price);
  const stock = toStock(req.body.stock);
  if (!name || name.length > 40 || !priceCents || stock === null || !IMAGES.includes(req.body.image)) {
    return res.sendStatus(400);
  }
  await db.addProduct({ name, priceCents, stock, image: req.body.image });
  res.redirect("/admin");
}));

router.post("/admin/products/:id", requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const cents = toCents(req.body.price);
  const stock = toStock(req.body.stock);
  if (!Number.isInteger(id) || !cents || stock === null) return res.sendStatus(400);
  await db.query("UPDATE products SET price_cents = $1, stock = $2, available = $3 WHERE id = $4", [
    cents,
    stock,
    req.body.available === "on",
    id,
  ]);
  res.redirect("/admin");
}));

module.exports = router;
