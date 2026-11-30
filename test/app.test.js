// Runs against TEST_DATABASE_URL when set; the database-less checks always run.
const test = require("node:test");
const assert = require("node:assert");

process.env.SESSION_SECRET = "test-secret";
process.env.ADMIN_EMAIL = "admin@example.test";
process.env.ADMIN_PASSWORD = "admin-test-password";
process.env.DATABASE_URL = "";
process.env.UPI_ID = "bakery@upi";
process.env.RESEND_API_KEY = "test-key";
process.env.MAIL_FROM = "shop@example.test";
process.env.APP_URL = "http://shop.example.test";

// Reset mails are captured here instead of being sent.
const sentMail = [];
const realFetch = global.fetch;
global.fetch = (url, options) => {
  if (!String(url).startsWith("https://api.resend.com")) return realFetch(url, options);
  sentMail.push(JSON.parse(options.body));
  return Promise.resolve(new Response("{}", { status: 200 }));
};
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
  assert.match(await (await call("/orders", { cookie })).text(), /₹150\.00/);
  assert.strictEqual((await call("/admin", { cookie })).status, 403);

  const login = await call("/login", { form: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } });
  assert.strictEqual(login.headers.get("location"), "/admin");
  const admin = cookieOf(login);
  const dashboard = await (await call("/admin", { cookie: admin })).text();
  assert.ok(dashboard.includes("&lt;b&gt;Test"), "customer name is escaped");
  assert.match(dashboard, /Customers<\/span><strong>1</);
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

test("UPI, password reset, photo upload and CSV", { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const person = { name: "=HYPERLINK(1)", phoneno: "7777777777", email: "f@example.test", password: "long-enough-pass" };
  const cookie = cookieOf(await call("/register", { json: person }));
  const admin = cookieOf(await call("/login", { form: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } }));
  const { orderId } = await (await call("/api/orders", { cookie, json: { items: [{ productId: 3, quantity: 2 }] } })).json();

  const pay = await (await call(`/orders/${orderId}/pay`, { cookie })).text();
  assert.match(pay, /am=60\.00/);
  assert.match(pay, /data:image\/png/);
  assert.strictEqual((await call(`/orders/${orderId}/pay`, { cookie: admin })).status, 302, "not their order");
  await call(`/admin/orders/${orderId}/paid`, { cookie: admin, form: {} });
  assert.strictEqual((await call(`/orders/${orderId}/pay`, { cookie })).status, 302, "already paid");

  assert.strictEqual((await call("/admin/orders.csv", { cookie })).status, 403);
  const csv = await (await call("/admin/orders.csv", { cookie: admin })).text();
  assert.ok(csv.includes(`"'=HYPERLINK(1)"`), "formula is neutralised");

  const upload = (who, type, body) =>
    fetch(`${base}/admin/products/3/image`, { method: "POST", redirect: "manual", headers: { cookie: who, "content-type": type }, body });
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(20)]);
  assert.strictEqual((await upload(cookie, "image/png", png)).status, 403);
  assert.strictEqual((await upload(admin, "image/png", Buffer.from("<script>"))).status, 400);
  assert.strictEqual((await upload(admin, "image/svg+xml", Buffer.from("<svg/>"))).status, 400);
  assert.strictEqual((await upload(admin, "image/png", Buffer.alloc(600 * 1024))).status, 413);
  assert.strictEqual((await upload(admin, "image/png", png)).status, 204);
  const image = (await (await call("/api/products")).json())[2].image;
  const served = await call(image);
  assert.strictEqual(served.headers.get("content-type"), "image/png");
  assert.deepStrictEqual(Buffer.from(await served.arrayBuffer()), png);

  await call("/forgot", { form: { email: "nobody@example.test" } });
  await call("/forgot", { form: { email: process.env.ADMIN_EMAIL } });
  assert.strictEqual(sentMail.length, 0);
  await call("/forgot", { form: { email: person.email } });
  await call("/forgot", { form: { email: person.email } });
  assert.strictEqual(sentMail.length, 1, "one mail per two minutes");
  const token = sentMail[0].text.match(/http:\/\/shop\.example\.test\/reset\?token=([0-9a-f]{64})/)[1];

  assert.strictEqual((await call("/reset", { form: { token, password: "short" } })).status, 400);
  assert.strictEqual((await call("/reset", { form: { token, password: "a-brand-new-pass" } })).status, 200);
  assert.strictEqual((await call("/reset", { form: { token, password: "another-new-pass" } })).status, 400);
  assert.strictEqual((await call("/orders", { cookie })).status, 302, "old session is ended");
  assert.strictEqual((await call("/login", { form: { email: person.email, password: person.password } })).status, 401);
  assert.strictEqual((await call("/login", { form: { email: person.email, password: "a-brand-new-pass" } })).status, 302);
});
