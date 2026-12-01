# Happy Belly Bakes - DBMS Bakery Management

Bakery shop and order management built with Node.js, Express, EJS and PostgreSQL.

**Live:** https://bakery-management-sigma.vercel.app · **Demo video and screenshots:** https://bakery-management-sigma.vercel.app/demo

## Demo

![Shop, product, cart, order, UPI QR and admin dashboard](docs/demo.gif)

| Shop | Admin dashboard |
|---|---|
| <img src="public/demo/shots/01-home.jpg" width="420" alt="Home page"> | <img src="public/demo/shots/11-dashboard.jpg" width="420" alt="Admin dashboard"> |

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Routes](#routes)
- [Database](#database)
- [Security](#security)
- [Run locally](#run-locally)
- [Test](#test)
- [Deploy](#deploy-vercel)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)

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

## How it works

### From cart to delivery

```mermaid
flowchart TD
    A[Browse breads] --> B["Add to cart<br/>(kept in the<br/>browser)"]
    B --> C{Logged in?}
    C -->|No| D["Sign up or log<br/>in"]
    D --> E
    C -->|Yes| E["Place order,<br/>pickup time<br/>optional"]
    E --> F[pending]
    F --> G[baking]
    G --> H[ready]
    H --> I[delivered]
    F -->|customer or staff cancels| X["cancelled:<br/>stock returned"]
```

### Placing an order

```mermaid
sequenceDiagram
    actor U as Customer
    participant S as Express
    participant P as PostgreSQL
    U->>S: POST /api/orders (product ids and quantities)
    S->>S: Session and input checks
    S->>P: BEGIN
    loop Each item, in product id order
        S->>P: UPDATE stock only if enough is left
    end
    alt Every item available
        S->>P: Insert order and order lines with server prices
        S->>P: COMMIT
        S-->>U: 201 order id
    else Something sold out
        S->>P: ROLLBACK
        S-->>U: 409 update your cart
    end
```

## Architecture

```mermaid
flowchart LR
    B["Browser: EJS<br/>pages, cart in<br/>localStorage"] --> V["Vercel<br/>function:<br/>api/index.js"]
    V --> A["Express app:<br/>app.js,<br/>src/routes.js"]
    A --> D["src/db.js:<br/>queries and<br/>transactions"]
    D --> P[(PostgreSQL)]
    A -->|optional| M["Resend: reset<br/>emails"]
    A -->|optional| Q["UPI QR code"]
```

| Path | Role |
|---|---|
| `app.js` | Express setup, signed cookie session, security headers, errors |
| `src/routes.js` | Pages, API, login limits, validation, admin actions |
| `src/db.js` | Connection pool, schema setup, order transactions |
| `src/products.js` | Starting catalogue |
| `src/mail.js` | Password reset email |
| `src/csv.js` | CSV export that spreadsheet apps cannot run as formulas |
| `db/schema.sql` | Tables, constraints, indexes, views |
| `views/` | EJS templates |
| `public/` | CSS, scripts, images, demo page |
| `demo/` | Records the demo video and screenshots |

## Routes

| Route | Who | Purpose |
|---|---|---|
| `/`, `/cart` | Anyone | Shop and cart |
| `/register`, `/login`, `/logout`, `/forgot`, `/reset` | Anyone | Accounts |
| `GET /api/products` | Anyone | Catalogue as JSON |
| `POST /api/orders` | Customer | Place an order |
| `/orders`, `/orders/:id/pay`, `/orders/:id/cancel` | Customer | History, UPI QR, cancel while pending |
| `/admin` and `/admin/...` | Staff | Dashboard, order status, paid flag, products, photos, CSV |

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

## Security

- Passwords hashed with bcrypt; session is a signed, HTTP-only, SameSite cookie, secure in production.
- Admin rights are checked in the database on every request.
- Five failed logins for an email and address block further tries for 15 minutes.
- Prices and totals come from the server, never from the browser.
- Reset links are random, stored only as hashes, work once and expire after 30 minutes.
- Uploaded photos must be JPG, PNG or WebP by content, up to 500 KB.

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

## Troubleshooting

| Problem | What to try |
|---|---|
| "Ordering is not available yet" | Set `DATABASE_URL` |
| Logged out after every restart | Set `SESSION_SECRET` |
| No staff account | Set `ADMIN_EMAIL` and `ADMIN_PASSWORD`, then restart |
| No "Forgot password" link | Needs `RESEND_API_KEY`, `MAIL_FROM` and `APP_URL` |
| No UPI QR | Set `UPI_ID` |

## Limitations

- Payments are not verified automatically: staff mark an order as paid.
- Order status does not update live; reload the page.
- Product photos are stored in the database, which suits a small catalogue.
