// Runs against TEST_DATABASE_URL when set; the database-less checks always run.
const test = require("node:test");
const assert = require("node:assert");

process.env.SESSION_SECRET = "test-secret";
process.env.ADMIN_EMAIL = "admin@example.test";
process.env.ADMIN_PASSWORD = "admin-test-password";
process.env.DATABASE_URL = "";
const app = require("../app");
const db = require("../src/db");

let server;
let base;
test.before(async () => {
  server = app.listen(0);
  base = `http://localhost:${server.address().port}`;
});
test.after(async () => {
  server.close();
  await db.close();
});

const call = (path, { cookie, json, form } = {}) =>
  fetch(base + path, {
    method: json || form ? "POST" : "GET",
    redirect: "manual",
    headers: {
      ...(cookie && { cookie }),
      ...(json && { "content-type": "application/json" }),
    },
    body: json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined,
  });
const cookieOf = (res) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

test("storefront works without a database", async () => {
  for (const path of ["/", "/cart", "/login", "/api/products", "/css/styles.css"]) {
    assert.strictEqual((await call(path)).status, 200, path);
  }
  assert.strictEqual((await call("/nope")).status, 404);
  assert.strictEqual((await call("/login", { form: { email: "a@b.co", password: "x" } })).status, 503);
});

test("protected pages need a login", async () => {
  assert.strictEqual((await call("/admin")).status, 302);
  assert.strictEqual((await call("/orders")).status, 302);
  assert.strictEqual((await call("/api/orders", { json: { items: [] } })).status, 401);
});

test("register, order and admin flow", { skip: !process.env.TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const person = { name: "<b>Test</b>", phoneno: "9999999999", email: "c@example.test", password: "long-enough-pass" };

  assert.strictEqual((await call("/register", { json: { ...person, password: "short" } })).status, 400);
  const registered = await call("/register", { json: person });
  assert.strictEqual(registered.status, 201);
  const cookie = cookieOf(registered);
  assert.strictEqual((await call("/register", { json: person })).status, 409);

  const stored = await db.query("SELECT password_hash FROM users WHERE email = $1", [person.email]);
  assert.notStrictEqual(stored.rows[0].password_hash, person.password);

  assert.strictEqual((await call("/login", { form: { email: person.email, password: "wrong" } })).status, 401);
  assert.strictEqual((await call("/login", { form: { email: person.email, password: person.password } })).status, 302);

  assert.strictEqual((await call("/api/orders", { cookie, json: { items: [{ productId: 1, quantity: -2 }] } })).status, 400);
  assert.strictEqual((await call("/api/orders", { cookie, json: { items: [{ productId: 99, quantity: 1 }] } })).status, 409);
  const order = await call("/api/orders", {
    cookie,
    json: { items: [{ productId: 1, quantity: 2, price_cents: 1 }, { productId: 3, quantity: 1 }] },
  });
  assert.strictEqual(order.status, 201);
  const { orderId } = await order.json();
  assert.match(await (await call("/orders", { cookie })).text(), /\$15\.00/);
  assert.strictEqual((await call("/admin", { cookie })).status, 403);

  const login = await call("/login", { form: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } });
  assert.strictEqual(login.headers.get("location"), "/admin");
  const admin = cookieOf(login);
  const dashboard = await (await call("/admin", { cookie: admin })).text();
  assert.ok(dashboard.includes("&lt;b&gt;Test"), "customer name is escaped");
  assert.strictEqual((await call(`/admin/orders/${orderId}`, { cookie: admin, form: { status: "ready" } })).status, 302);
  assert.strictEqual((await call("/admin/products/2", { cookie: admin, form: { price: "9.5", stock: "25" } })).status, 302);
  const products = await (await call("/api/products")).json();
  assert.deepStrictEqual([products[1].price_cents, products[1].available], [950, false]);
});

test("stock, cancel, pickup, new product and login limit", { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const person = { name: "Second", phoneno: "8888888888", email: "d@example.test", password: "long-enough-pass" };
  const cookie = cookieOf(await call("/register", { json: person }));
  const admin = cookieOf(await call("/login", { form: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } }));
  const stockOf = async (id) => (await (await call("/api/products")).json()).find((p) => p.id === id).stock;
  const order = (quantity, extra) => call("/api/orders", { cookie, json: { items: [{ productId: 4, quantity }], ...extra } });

  await call("/admin/products/4", { cookie: admin, form: { price: "5", stock: "3", available: "on" } });
  assert.strictEqual((await order(4)).status, 409);
  assert.strictEqual(await stockOf(4), 3);

  // Two buyers race for the last loaves: only one may win.
  const race = await Promise.all([order(2), order(2)]);
  assert.deepStrictEqual(race.map((r) => r.status).sort(), [201, 409]);
  assert.strictEqual(await stockOf(4), 1);
  const { orderId } = await race.find((r) => r.status === 201).json();

  const other = cookieOf(await call("/register", { json: { ...person, email: "e@example.test" } }));
  assert.strictEqual((await call(`/orders/${orderId}/cancel`, { cookie: other, form: {} })).status, 409);
  assert.strictEqual((await call(`/orders/${orderId}/cancel`, { cookie, form: {} })).status, 302);
  assert.strictEqual((await call(`/orders/${orderId}/cancel`, { cookie, form: {} })).status, 409);
  assert.strictEqual((await call(`/admin/orders/${orderId}`, { cookie: admin, form: { status: "ready" } })).status, 409);
  assert.strictEqual(await stockOf(4), 3, "stock is returned once");

  assert.strictEqual((await order(1, { pickupAt: "2001-01-01T10:00" })).status, 400);
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16);
  assert.strictEqual((await order(1, { pickupAt: tomorrow })).status, 201);

  const added = { name: "Brioche", price: "4.5", stock: "10", image: "/img/favorite-bread-1.png" };
  assert.strictEqual((await call("/admin/products", { cookie, form: added })).status, 403);
  assert.strictEqual((await call("/admin/products", { cookie: admin, form: { ...added, image: "https://evil.test/x.png" } })).status, 400);
  assert.strictEqual((await call("/admin/products", { cookie: admin, form: added })).status, 302);
  assert.strictEqual(await stockOf(7), 10);
  const dashboard = await (await call("/admin", { cookie: admin })).text();
  assert.match(dashboard, /Best sellers[\s\S]*Multigrain/);

  const wrong = () => call("/login", { form: { email: person.email, password: "nope" } });
  for (let i = 0; i < 5; i++) assert.strictEqual((await wrong()).status, 401);
  assert.strictEqual((await wrong()).status, 429);
});
