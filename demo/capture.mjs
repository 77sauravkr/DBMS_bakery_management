// Records the demo: screenshots of every feature, a captioned tour video and public/demo/index.html.
// Runs the app on this machine against a throwaway database with sample people.
//
//   DEMO_DATABASE_URL=postgres://localhost:5432/bakery_demo npm run demo
//
// The database name must contain "demo": it is wiped. Needs ffmpeg and Playwright's Chromium
// (npx playwright-core install chromium, or set PW_EXECUTABLE to a browser you already have).
import { chromium } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { writePage } from "./page.mjs";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "public/demo");
const BASE = "http://localhost:5290";
const SIZE = { width: 1280, height: 800 };
const PASSWORD = "demo-password-123";
const ADMIN = "staff@example.com";
const database = process.env.DEMO_DATABASE_URL || "";
if (!/demo[^/]*$/.test(database)) throw new Error('Set DEMO_DATABASE_URL to a database whose name contains "demo".');

async function wipe() {
  const client = new pg.Client({ connectionString: database });
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await client.end();
}

async function startServer() {
  await wipe();
  const server = spawn(process.execPath, ["app.js"], {
    cwd: root,
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...process.env,
      PORT: "5290",
      NODE_ENV: "development",
      DATABASE_URL: database,
      SESSION_SECRET: "demo-only",
      ADMIN_EMAIL: ADMIN,
      ADMIN_PASSWORD: PASSWORD,
      UPI_ID: "demo-bakery@invalid",
      UPI_NAME: "DEMO ONLY - do not pay",
      RESEND_API_KEY: "",
    },
  });
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${BASE}/login`).then((r) => r.ok, () => false)) return () => server.kill();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  server.kill();
  throw new Error("The app did not start");
}

// Two other customers order off camera, so the dashboard has something to show.
async function seedOrders() {
  const people = [
    ["Umang Anand", "umang@example.com", "9000000001", [[1, 2], [5, 1]]],
    ["Ujwal", "ujwal@example.com", "9000000002", [[4, 3], [2, 1]]],
  ];
  for (const [name, email, phoneno, items] of people) {
    const registered = await fetch(`${BASE}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, phoneno, password: PASSWORD }),
    });
    const cookie = registered.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const order = await fetch(`${BASE}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ items: items.map(([productId, quantity]) => ({ productId, quantity })) }),
    });
    if (!order.ok) throw new Error("Could not seed an order");
  }
}

// Caption bar and a visible pointer, for the video only.
const OVERLAY = () => {
  addEventListener("DOMContentLoaded", () => {
    const bar = document.createElement("div");
    bar.id = "demo-caption";
    bar.style.cssText =
      "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:100000;pointer-events:none;background:rgba(0,0,0,.92);color:#fff;border:1px solid #f5a34a;font:600 19px system-ui,sans-serif;padding:11px 22px;border-radius:999px;white-space:nowrap;display:none";
    const dot = document.createElement("div");
    dot.style.cssText =
      "position:fixed;z-index:100001;pointer-events:none;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(245,163,74,.6);border:2px solid #fff;left:-50px;top:-50px;transition:left .25s,top .25s";
    document.body.append(bar, dot);
    addEventListener("mousemove", (e) => Object.assign(dot.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }), true);
    const text = sessionStorage.getItem("demo-caption");
    if (text) Object.assign(bar, { textContent: text }).style.display = "block";
  });
};

async function tour(browser, video) {
  const videoDir = video && mkdtempSync(path.join(tmpdir(), "bakery-video-"));
  const options = { baseURL: BASE, viewport: SIZE, locale: "en-IN", timezoneId: "Asia/Kolkata" };
  const context = await browser.newContext({ ...options, ...(video && { recordVideo: { dir: videoDir, size: SIZE } }) });
  if (video) await context.addInitScript(OVERLAY);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(20_000);

  const caption = async (text) => {
    if (!video) return;
    await page.evaluate((value) => {
      sessionStorage.setItem("demo-caption", value);
      const bar = document.getElementById("demo-caption");
      if (bar) Object.assign(bar, { textContent: value }).style.display = "block";
    }, text);
    await page.waitForTimeout(900);
  };
  const shot = async (name, target = page) => {
    if (video) return target.waitForTimeout(1500);
    await target.waitForTimeout(600);
    await target.screenshot({ path: path.join(out, "shots", `${name}.jpg`), type: "jpeg", quality: 82 });
    console.log(`  ${name}`);
  };
  const click = async (locator) => {
    if (video) {
      await locator.hover();
      await page.waitForTimeout(350);
    }
    await locator.click();
  };
  const type = (locator, text) => (video ? locator.pressSequentially(text, { delay: 35 }) : locator.fill(text));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const show = async (locator) => {
    await locator.evaluate((el, smooth) => el.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "instant" }), video);
    // The shop's scroll animations take a moment to finish.
    await page.waitForTimeout(video ? 1500 : 3000);
  };

  // Shop
  await page.goto("/");
  await caption("Happy Belly Bakes: a bakery shop and order manager on PostgreSQL");
  await page.waitForTimeout(2800);
  await shot("01-home");
  await caption("Prices and stock come straight from the database");
  await show(page.locator("#favorite"));
  await shot("02-favourites");
  await caption("Pick a bread and choose how many");
  await click(page.locator('[data-id="5"] h2'));
  await click(button("More"));
  await shot("03-product");
  await click(button("Add to Cart"));
  await click(button("Add Whole Grain to cart"));

  // Sign up
  await page.goto("/login");
  await caption("Log in, or flip the card to sign up");
  await shot("04-login");
  await click(page.locator('label[for="reg-log"]'));
  await page.waitForTimeout(800);
  const form = page.locator("#registrationForm");
  await type(form.getByPlaceholder("Full Name"), "Sourav Kumar");
  await type(form.getByPlaceholder("Phone Number"), "9000000000");
  await type(form.getByPlaceholder("Email"), "sourav@example.com");
  await type(form.getByPlaceholder("Password (8+ characters)"), PASSWORD);
  await shot("05-sign-up");
  await click(form.getByRole("button", { name: "Register" }));
  await page.waitForURL(`${BASE}/`);

  // Order
  await page.goto("/cart");
  await button("Place order").waitFor();
  await caption("The cart is saved in the browser; add a pickup time");
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await page.locator("#pickup").fill(`${tomorrow}T17:30`);
  await shot("06-cart");
  await caption("The server sets the price and reduces stock in one transaction");
  await click(button("Place order"));
  await page.getByText(/placed/).waitFor();
  await shot("07-order-placed");
  await click(link("My Orders"));
  await caption("My orders: pay by UPI or cancel while pending");
  await shot("08-my-orders");
  await click(link("Pay by UPI"));
  await page.getByAltText("UPI QR code").waitFor();
  await caption("A UPI QR for the exact amount (demo ID, not payable)");
  await shot("09-upi-qr");

  await page.goto("/");
  await click(button("Add Wheat to cart"));
  await page.goto("/cart");
  await click(button("Place order"));
  await page.getByText(/placed/).waitFor();
  await page.goto("/orders");
  await caption("Cancelling returns the bread to stock");
  await click(button("Cancel").first());
  await page.getByText("cancelled").waitFor();
  await shot("10-cancelled");
  await click(button("Logout"));

  // Staff
  await page.goto("/login");
  await caption("Now the bakery staff logs in");
  const login = page.locator("#loginForm");
  await type(login.getByPlaceholder("Email"), ADMIN);
  await type(login.getByPlaceholder("Password"), PASSWORD);
  await click(login.getByRole("button", { name: "Login" }));
  await page.getByRole("heading", { name: "Dashboard" }).waitFor();
  await caption("Dashboard: totals, 7-day sales and best sellers from SQL views");
  await shot("11-dashboard");
  await show(page.getByRole("heading", { name: "Orders", exact: true }));
  await caption("Mark payments, move orders along, download CSV");
  await shot("12-orders");
  await click(page.getByRole("button", { name: "Toggle payment of order 3" }));
  const status = page.getByRole("combobox", { name: "Status of order 3" });
  await show(page.getByRole("heading", { name: "Orders", exact: true }));
  await status.selectOption("baking");
  await click(status.locator("..").getByRole("button", { name: "Save" }));
  await show(page.getByRole("heading", { name: "Orders", exact: true }));
  await shot("13-order-updated");

  await show(page.getByRole("heading", { name: "Products" }));
  await caption("Change price, stock and availability");
  const stock = page.getByRole("spinbutton", { name: "Stock of French" });
  await stock.fill("3");
  await click(stock.locator("..").getByRole("button", { name: "Save" }));
  await show(page.getByRole("heading", { name: "Products" }));
  await shot("14-products");
  await caption("Upload a new product photo");
  await page.locator('input[data-product="2"]').setInputFiles(path.join(root, "public/img/home-bread.png"));
  await page.getByText("Photo updated.").waitFor();
  await shot("15-photo-upload");
  await caption("Add a new bread to the shop");
  await type(page.getByRole("textbox", { name: "Name" }), "Garlic Loaf");
  await type(page.getByRole("spinbutton", { name: "Price", exact: true }), "90");
  await type(page.getByRole("spinbutton", { name: "Stock", exact: true }), "12");
  await shot("16-add-bread");
  await click(button("Add"));
  await page.getByRole("spinbutton", { name: "Stock of Garlic Loaf" }).waitFor();
  await page.goto("/");
  await caption("The shop shows the changes at once");
  await show(page.locator("#favorite"));
  const added = page.locator(".favorite__card", { hasText: "Garlic Loaf" });
  await added.evaluate((el, smooth) => el.scrollIntoView({ block: "end", behavior: smooth ? "smooth" : "instant" }), video);
  await page.waitForTimeout(video ? 2500 : 2000);
  await shot("17-shop-updated");

  // Phone
  if (!video) {
    const phoneContext = await browser.newContext({ ...options, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const phone = await phoneContext.newPage();
    await phone.goto("/");
    await phone.waitForTimeout(3000);
    await shot("18-mobile-home", phone);
    await phone.locator("#favorite").evaluate((el) => el.scrollIntoView({ behavior: "instant" }));
    await phone.waitForTimeout(3000);
    await shot("19-mobile-breads", phone);
    await phone.locator('[data-add="1"]').click();
    await phone.goto("/cart");
    await phone.getByRole("button", { name: "Place order" }).waitFor();
    await shot("20-mobile-cart", phone);
    await phoneContext.close();
  }

  await context.close();
  if (errors.length) throw new Error(`Script errors in the app:\n${errors.join("\n")}`);
  if (video) {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", await page.video().path(), "-c:v", "libx264", "-preset", "slow", "-crf", "28", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", path.join(out, "bakery-demo.mp4")]);
    rmSync(videoDir, { recursive: true });
  }
}

const browser = await chromium.launch({ executablePath: process.env.PW_EXECUTABLE || undefined });
try {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(path.join(out, "shots"), { recursive: true });
  for (const video of [false, true]) {
    console.log(video ? "Recording the video..." : "Taking screenshots...");
    const stop = await startServer();
    try {
      await seedOrders();
      await tour(browser, video);
    } finally {
      stop();
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
  writePage(out);
  console.log("Done. See public/demo/");
} finally {
  await browser.close();
}
