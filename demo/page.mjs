// Writes the static /demo page around the captured media.
import { writeFileSync } from "node:fs";
import path from "node:path";

const sections = {
  "Customer": [
    ["01-home", "Home page"],
    ["02-favourites", "Breads with price and stock from the database"],
    ["03-product", "Product popup with quantity"],
    ["04-login", "Login"],
    ["05-sign-up", "Sign up"],
    ["06-cart", "Cart with optional pickup time"],
    ["07-order-placed", "Order placed"],
    ["08-my-orders", "My orders"],
    ["09-upi-qr", "UPI QR (demo ID, not payable)"],
    ["10-cancelled", "Cancel a pending order"],
  ],
  "Admin": [
    ["11-dashboard", "Totals, daily sales, best sellers"],
    ["12-orders", "All orders and CSV download"],
    ["13-order-updated", "Payment and status updated"],
    ["14-products", "Price, stock and availability"],
    ["15-photo-upload", "Product photo upload"],
    ["16-add-bread", "Add a bread"],
    ["17-shop-updated", "The shop after the changes"],
  ],
  "On a phone": [
    ["18-mobile-home", "Home"],
    ["19-mobile-breads", "Breads"],
    ["20-mobile-cart", "Cart"],
  ],
};

export function writePage(out) {
  const body = Object.entries(sections)
    .map(([title, shots]) => {
      const figures = shots
        .map(([name, text]) => `        <figure><a href="/demo/shots/${name}.jpg"><img src="/demo/shots/${name}.jpg" alt="${text}" loading="lazy" /></a><figcaption>${text}</figcaption></figure>`)
        .join("\n");
      return `      <h2>${title}</h2>\n      <div class="grid${title === "On a phone" ? " phone" : ""}">\n${figures}\n      </div>`;
    })
    .join("\n");
  writeFileSync(
    path.join(out, "index.html"),
    `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Demo - Happy Belly Bakes</title>
    <link rel="shortcut icon" href="/img/favicon.png" type="image/x-icon" />
    <link rel="stylesheet" href="/css/pages.css" />
    <style>
      main { max-width: 1100px; }
      video, figure img { width: 100%; border-radius: 12px; border: 1px solid #2a2a2a; display: block; }
      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 20px; }
      .grid.phone { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }
      figure { margin: 0; }
      figcaption { color: #bbb; font-size: 0.9rem; padding-top: 6px; }
    </style>
  </head>
  <body>
    <header class="top"><a href="/" class="brand">Happy Belly Bakes</a><nav><a href="/">Open the shop</a><a href="https://github.com/77sauravkr/DBMS_bakery_management">Code</a></nav></header>
    <main>
      <h1>Demo</h1>
      <p>A bakery shop and order manager built with Node.js, Express, EJS and PostgreSQL. Everything below is recorded from the app with sample people and orders.</p>
      <video controls preload="metadata" poster="/demo/shots/01-home.jpg" src="/demo/bakery-demo.mp4"></video>
${body}
    </main>
  </body>
</html>
`
  );
}
