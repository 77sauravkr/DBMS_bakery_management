# Happy Belly Bakes - DBMS Bakery Management

Bakery shop and order management built with Node.js, Express, EJS and PostgreSQL.

**Live:** https://bakery-management-sigma.vercel.app · **Demo video and screenshots:** https://bakery-management-sigma.vercel.app/demo

![Home page](public/demo/shots/01-home.jpg)

## Features

- Shop page with product popup and a cart that persists in the browser
- Sign up and login (bcrypt password hashes, signed cookie session)
- Checkout with prices computed on the server inside a transaction
- Stock tracking: ordering reduces stock atomically, cancelling returns it
- Optional pickup time, order history, cancel while pending
- Admin dashboard: totals, 7-day sales, best sellers, order status, price and stock, new products
- Login attempts limited per email and address
- Prices in rupees, UPI QR for unpaid orders (staff confirm the payment)
- Password reset by email, with one-time links that expire
- Product photo upload (stored in PostgreSQL), CSV export of orders

## Database

Defined in [db/schema.sql](db/schema.sql). The app creates and upgrades it on first use.

```mermaid
erDiagram
  users ||--o{ orders : places
  orders ||--|{ order_items : contains
  products ||--o{ order_items : "appears in"
  users {
    int id PK
    text name
    text phone
    text email UK
    text password_hash
    boolean is_admin
  }
  products {
    int id PK
    text name
    int price_cents
    text image
    boolean available
    int stock
  }
  orders {
    int id PK
    int user_id FK
    text status
    int total_cents
    timestamptz pickup_at
    boolean paid
    timestamptz created_at
  }
  order_items {
    int order_id PK, FK
    int product_id PK, FK
    int quantity
    int price_cents
  }
```

Amounts are whole paise in the `*_cents` columns. `password_resets` keeps hashed one-time tokens and `product_images` holds uploaded photos. `login_failures` stores recent failed logins. Reporting uses two views, `product_sales` and `daily_sales`.

DBMS concepts used:

- **Normalisation:** order lines live in `order_items`; the price paid is stored per line because product prices change.
- **Constraints:** primary, foreign and unique keys, plus `CHECK` on status, quantity, price and stock.
- **Transactions:** an order and its stock changes succeed or fail together.
- **Concurrency:** `UPDATE ... WHERE stock >= quantity` stops two buyers taking the last loaf.
- **Views, indexes, joins and aggregates** drive the dashboard and order lists.

## Optional settings

| Variable | Turns on |
|---|---|
| `UPI_ID`, `UPI_NAME` | UPI QR payments |
| `RESEND_API_KEY`, `MAIL_FROM`, `APP_URL` | Password reset emails |

## Run locally

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev
```

Open http://localhost:8000. `ADMIN_EMAIL` and `ADMIN_PASSWORD` create the staff account.

## Test

```bash
TEST_DATABASE_URL=postgres://localhost:5432/bakery_test npm test
```

Without `TEST_DATABASE_URL` the database tests are skipped. Use an empty database.

## Record the demo again

```bash
DEMO_DATABASE_URL=postgres://localhost:5432/bakery_demo npm run demo
```

The database is wiped, so its name must contain "demo". Needs ffmpeg and Playwright's Chromium.

## Deploy (Vercel)

Set `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`, then run `vercel deploy --prod`.
Without `DATABASE_URL` the shop still loads, but login and ordering are unavailable.
