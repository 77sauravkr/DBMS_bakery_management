const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("./db");

const router = express.Router();
const STATUSES = ["pending", "baking", "ready", "delivered", "cancelled"];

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
  const { rows } = await db.query("SELECT * FROM users WHERE email = $1", [email]);
  if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash))) {
    return res.status(401).render("login", { error: "Invalid email or password" });
  }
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
  res.status(201).json({ orderId: await db.createOrder(req.session.user.id, items) });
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
  res.render("admin", {
    stats: stats.rows[0],
    orders: await db.listOrders(),
    products: await db.listProducts(),
    statuses: STATUSES,
  });
}));

router.post("/admin/orders/:id", requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !STATUSES.includes(req.body.status)) return res.sendStatus(400);
  await db.query("UPDATE orders SET status = $1 WHERE id = $2", [req.body.status, id]);
  res.redirect("/admin");
}));

router.post("/admin/products/:id", requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const cents = Math.round(Number(req.body.price) * 100);
  if (!Number.isInteger(id) || !(cents > 0 && cents <= 1000000)) return res.sendStatus(400);
  await db.query("UPDATE products SET price_cents = $1, available = $2 WHERE id = $3", [
    cents,
    req.body.available === "on",
    id,
  ]);
  res.redirect("/admin");
}));

module.exports = router;
