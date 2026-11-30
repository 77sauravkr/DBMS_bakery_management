# Happy Belly Bakes - DBMS Bakery Management

Bakery shop and order management built with Node.js, Express, EJS and PostgreSQL.

## Features

- Shop page with product popup and a cart that persists in the browser
- Sign up and login (bcrypt password hashes, signed cookie session)
- Checkout with prices computed on the server inside a transaction
- Order history for customers
- Admin dashboard: totals, order status updates, price and availability

## Database

Four tables - `users`, `products`, `orders`, `order_items` - defined in [db/schema.sql](db/schema.sql).
The app creates them and seeds the products on first use.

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

## Deploy (Vercel)

Set `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`, then run `vercel deploy --prod`.
Without `DATABASE_URL` the shop still loads, but login and ordering are unavailable.
