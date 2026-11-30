const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const QRCode = require("qrcode");
const db = require("./db");
const mail = require("./mail");
const toCsv = require("./csv");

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
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const validPassword = (value) => typeof value === "string" && value.length >= 8 && Buffer.byteLength(value) <= 72;
const upiReady = () => /^[\w.-]+@[\w.-]+$/.test(process.env.UPI_ID || "");

// The magic bytes must agree with the declared type.
const looksLike = {
  "image/jpeg": (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  "image/webp": (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP",
};

// The signed-in user as the database sees them now; null once a password reset has ended the session.
const currentUser = async (req) => {
  if (!req.session.user) return null;
  const { rows } = await db.query("SELECT is_admin, session_version FROM users WHERE id = $1", [req.session.user.id]);
  if (rows[0] && rows[0].session_version === (req.session.user.v || 0)) return rows[0];
  req.session = null;
  return null;
};

const requireLogin = wrap(async (req, res, next) => {
  if (await currentUser(req)) return next();
  if (req.path.startsWith("/api/")) return res.status(401).json({ message: "Please log in to order." });
  res.redirect("/login");
});

// Checked against the database so a removed admin loses access immediately.
const requireAdmin = wrap(async (req, res, next) => {
  const user = await currentUser(req);
  if (!user) return res.redirect("/login");
  if (user.is_admin) return next();
  res.status(403).render("message", { title: "Not allowed", text: "This page is for the bakery staff." });
});

const signIn = (req, user) => {
  req.session.user = { id: user.id, name: user.name, isAdmin: user.is_admin, v: user.session_version };
};

router.use((req, res, next) => {
  res.locals.canReset = mail.configured();
  next();
});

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
  else if (!validPassword(password)) problem = "Password must be 8 to 72 characters.";
  if (problem) return res.status(400).json({ message: problem });

  const { rows } = await db.query(
    `INSERT INTO users (name, phone, email, password_hash) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING RETURNING id, name, is_admin, session_version`,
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
  res.render("orders", { orders: await db.listOrders(req.session.user.id), upi: upiReady() });
}));

router.get("/orders/:id/pay", requireLogin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!upiReady() || !Number.isInteger(id)) return res.sendStatus(404);
  const { rows } = await db.query(
    "SELECT total_cents FROM orders WHERE id = $1 AND user_id = $2 AND NOT paid AND status <> 'cancelled'",
    [id, req.session.user.id]
  );
  if (!rows[0]) return res.redirect("/orders");
  const link = `upi://pay?${new URLSearchParams({
    pa: process.env.UPI_ID,
    pn: process.env.UPI_NAME || "Happy Belly Bakes",
    am: (rows[0].total_cents / 100).toFixed(2),
    cu: "INR",
    tn: `Order ${id}`,
  }).toString().replace(/\+/g, "%20")}`;
  res.render("pay", { id, link, total: rows[0].total_cents, upiId: process.env.UPI_ID, qr: await QRCode.toDataURL(link, { width: 260 }) });
}));

router.get("/forgot", (req, res) => {
  if (!mail.configured()) return res.sendStatus(404);
  res.render("forgot", { sent: false });
});

router.post("/forgot", wrap(async (req, res) => {
  if (!mail.configured()) return res.sendStatus(404);
  const email = clean(req.body.email).toLowerCase();
  // Staff passwords come from the server settings, so they are not reset by email.
  const { rows } = await db.query(
    `SELECT id FROM users u WHERE email = $1 AND NOT is_admin AND NOT EXISTS
       (SELECT 1 FROM password_resets r WHERE r.user_id = u.id AND r.created_at > now() - interval '2 minutes')`,
    [email]
  );
  if (rows[0]) {
    const token = crypto.randomBytes(32).toString("hex");
    await db.query("INSERT INTO password_resets (token_hash, user_id) VALUES ($1, $2)", [sha256(token), rows[0].id]);
    await mail.sendResetLink(email, token).catch((error) => console.error("Reset mail failed:", error.message));
  }
  // The same answer either way, so the form does not reveal who has an account.
  res.render("forgot", { sent: true });
}));

router.get("/reset", (req, res) => {
  res.set("Referrer-Policy", "no-referrer");
  res.render("reset", { token: clean(req.query.token), error: null });
});

router.post("/reset", wrap(async (req, res) => {
  const token = clean(req.body.token);
  if (!validPassword(req.body.password)) {
    return res.status(400).render("reset", { token, error: "Password must be 8 to 72 characters." });
  }
  await db.resetPassword(sha256(token), await bcrypt.hash(req.body.password, 10));
  req.session = null;
  res.render("message", { title: "Password changed", text: "You can now log in with your new password." });
}));

router.get("/images/:id", wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.sendStatus(404);
  const { rows } = await db.query("SELECT mime, data FROM product_images WHERE product_id = $1", [id]);
  if (!rows[0]) return res.sendStatus(404);
  // The URL changes with every upload, so it can be cached for a long time.
  res.set("Cache-Control", "public, max-age=31536000, immutable").type(rows[0].mime).send(rows[0].data);
}));

router.post("/admin/products/:id/image", requireAdmin, express.raw({ type: Object.keys(looksLike), limit: "500kb" }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const mime = req.get("content-type");
  if (!Number.isInteger(id) || !Buffer.isBuffer(req.body) || !looksLike[mime]?.(req.body)) {
    return res.status(400).json({ message: "Choose a JPG, PNG or WebP picture." });
  }
  await db.saveImage(id, mime, req.body);
  res.sendStatus(204);
}));

router.get("/admin/orders.csv", requireAdmin, wrap(async (req, res) => {
  const orders = await db.listOrders(undefined, null);
  const rows = orders.map((o) => [
    o.id,
    req.app.locals.when(o.created_at),
    o.customer,
    o.phone,
    o.items,
    (o.total_cents / 100).toFixed(2),
    o.status,
    o.paid ? "yes" : "no",
    o.pickup_at ? req.app.locals.when(o.pickup_at) : "",
  ]);
  rows.unshift(["Order", "Placed", "Customer", "Phone", "Items", "Total (INR)", "Status", "Paid", "Pickup"]);
  res.attachment("orders.csv").type("text/csv; charset=utf-8").send(`\ufeff${toCsv(rows)}`);
}));

router.post("/admin/orders/:id/paid", requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.sendStatus(400);
  await db.query("UPDATE orders SET paid = NOT paid WHERE id = $1", [id]);
  res.redirect("/admin");
}));

router.get("/admin", requireAdmin, wrap(async (req, res) => {
  const stats = await db.query(
    `SELECT count(*) AS orders,
            count(*) FILTER (WHERE status IN ('pending', 'baking')) AS open,
            coalesce(sum(total_cents) FILTER (WHERE status <> 'cancelled'), 0) AS revenue,
            (SELECT count(*) FROM users u WHERE NOT u.is_admin OR EXISTS (SELECT 1 FROM orders x WHERE x.user_id = u.id)) AS customers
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
