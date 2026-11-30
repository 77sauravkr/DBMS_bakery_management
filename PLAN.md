# Plan: production fix (classified: Complex - DB schema, auth, multi-file)

1. Postgres schema (users, products, orders, order_items); remove dead Mongo/commented code.
2. Auth: bcrypt, signed cookie session, admin from env, protected routes.
3. One cart shared by home and cart page; real checkout with server-side prices.
4. My Orders page and a real admin dashboard.
5. Hygiene: untrack node_modules and .env, assets/ -> public/, Vercel config, tests.
