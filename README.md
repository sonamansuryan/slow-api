# product-dashboard

The operations team's product dashboard. It lists every product in the marketplace with its price, stock and sales, and each product opens to show who owns it. The backend is an Express API over MySQL, the frontend a React page.

## Stack

| Part | Technology | Local address |
|---|---|---|
| Frontend | React 19, Vite 8 | http://localhost:5173 |
| API | Node.js 22, Express 5 | http://localhost:4000 |
| Database | MySQL 8.4, Sequelize 6 with sequelize-cli migrations | `localhost:3309` |

Docker Compose runs MySQL. The API and the frontend run on your machine. In development, Vite forwards every `/api` request to the API.

## Run it

API, from `backend/`:

```bash
cd backend
cp .env.example .env
docker compose up -d
npm install
npm run db:migrate
npm run db:seed
npm start
```

Frontend, in a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. In `backend/`, `npm run dev` restarts the API on file changes and `npm run db:reset` drops, migrates and reseeds. In `frontend/`, `npm run build` followed by `npm run preview` serves the production build on http://localhost:4173.

If port 3309 is taken on your machine, change `DB_PORT` in `backend/.env` before `docker compose up`.

## How the dashboard works

- It shows 50 products at a time, one row per product, sorted by name: product, category, price, stock, units sold and revenue. Previous and Next move between pages; the header shows the page number and the total number of products.
- It loads the current page from `GET /api/dashboard?page=N` and loads it again 15 seconds after the previous load has finished, so the numbers stay current. While the browser tab is hidden it doesn't reload; it reloads at once when the tab is shown again.
- Clicking a row opens it and loads the product's owner from `GET /api/owners/:id`: name, company, email, phone, city, owner since, and how many products they sell. The open row reloads its owner together with the page. Clicking again closes it. One row is open at a time.

## Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Database connectivity check |
| GET | `/api/dashboard` | One page of products, sorted by name, with their sales totals |
| GET | `/api/owners/:id` | One owner, with how many products they sell |

`GET /api/dashboard` takes two optional query parameters: `page` (default 1) and `pageSize` (default 50, at most 100). A value that isn't a positive integer, or a `pageSize` above 100, returns 400. A page after the last one returns an empty `products` list.

```bash
curl "http://localhost:4000/api/dashboard?page=1"
```

With the default seed there are 500 products, so 10 pages of 50. This example shows only the first product of page 1:

```json
{
  "updatedAt": "2026-11-06T08:17:39.380Z",
  "page": 1,
  "pageSize": 50,
  "total": 500,
  "products": [
    {
      "id": 10,
      "name": "Basic Bag 10",
      "category": "Books",
      "priceCents": 3287,
      "stock": 311,
      "ownerId": 31,
      "sales": {
        "units": 56,
        "revenueCents": 184072
      }
    }
  ]
}
```

`GET /api/owners/:id` returns 400 for an id that isn't a positive integer and 404 for an unknown owner:

```bash
curl http://localhost:4000/api/owners/31
```

```json
{
  "id": 31,
  "name": "Grace Lewis",
  "company": "Lewis Supply",
  "email": "grace.lewis.31@example.com",
  "phone": "+1 555 0124",
  "city": "Vienna",
  "createdAt": "2025-07-28T08:09:51.000Z",
  "productCount": 7
}
```

## Scripts

Run them from `backend/`.

| Command | What it does |
|---|---|
| `npm run db:migrate` | Apply migrations |
| `npm run db:seed` | Insert test data: `SEED_PRODUCTS` products, 500 by default, one owner per 10 products and about 50 sales per product. The data is the same on every run. Refuses on a non-empty table |
| `npm run db:reset` | Drop all tables, migrate and seed again |
| `SEED_PRODUCTS=20000 npm run db:reset` | Production-sized data: 2,000 owners, 20,000 products, about 1,000,000 sales. Takes about 10 seconds |

## Environment variables

In `backend/.env`:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | HTTP port of the API |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | see `.env.example` | MySQL connection. Docker Compose reads the same values |
| `SEED_PRODUCTS` | `500` | How many products `db:seed` creates |
| `SQL_LOG` | `0` | `1` prints every SQL query |

## Known issues

In production:

- About 2,000 owners and 20,000 products, with about 1,000,000 sales over the last two years.
- Around ten people from the operations team keep the dashboard open during working hours.
- They mostly look at the first screen of products. They open a handful of rows a day to check an owner.

What happens today:

- With production data, the dashboard takes about 7 seconds to appear. Every load downloads about 19 MB, and the page loads again every 15 seconds.
- While the page is open, opening a row feels sluggish.
- When several people load the dashboard at once, it gets slower for everyone. Five loads at the same time take over 20 seconds each.
- With the default seed it looks fine, so the problem does not show up in development.

Measured on a developer machine, with the production build of the frontend:

| Data | API response time | Response size | Dashboard appears after |
|---|---|---|---|
| Default seed, 500 products | 0.13 s | 0.5 MB | 0.2 s |
| 5,000 products | 1.1 s | 4.8 MB | 1.3 s |
| Production size, 20,000 products | 5.8 s | 19.3 MB | 6.8 s |

## Your task

Find out why the dashboard is slow with production data, and make it fast. You may change the API, the frontend and the database: what is loaded, when it is loaded, and how.

Requirements:

1. Reproduce and investigate the performance problem.
2. Identify the main bottleneck using appropriate debugging or profiling tools.
3. Analyze database queries and application logic where relevant.
4. Implement an optimization based on the findings.
5. Compare performance before and after the change.
6. Ensure that the optimization does not break existing functionality.

Expected outcome:

- The dashboard appears quickly with production-sized data, also when several people have it open.
- Everything the operations team can do today still works: see all products with price, stock and sales, and open a product to see its owner.

How we work:

- Research freely: official documentation first, anything else that helps. Keep a note of what you relied on.
- When blocked, ask a focused question and include what you already tried.
- Commit in small steps so the path you took is visible.
- At the end we review the implementation together. Be ready to walk through the code, explain the trade-offs you made, and name what you would do differently with more time.
