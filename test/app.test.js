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
  assert.strictEqual((await call("/admin/products/2", { cookie: admin, form: { price: "9.5" } })).status, 302);
  const products = await (await call("/api/products")).json();
  assert.deepStrictEqual([products[1].price_cents, products[1].available], [950, false]);
});
