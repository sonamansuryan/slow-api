# Performance notes

Measurements, findings, decisions and sources for the dashboard performance task (README, "Your task").

**Summary.** The dashboard was slow because the API ran one owner query per product (20,000 per load) and counted each owner's products by scanning all products, sent 19.3 MB of which two thirds was never shown, and the browser rendered all 20,000 rows; every open tab repeated this every 15 seconds. Now a page of 50 products takes about 7 ms in the API and 7.4 KB on the wire, and the dashboard appears in under 0.1 s instead of 10.5 s. See "Before and after" and "Notes for the review" near the end.

## Environment

- Machine: Intel Core i3-10100 (4 cores, 8 threads), 15 GiB RAM, Ubuntu 24.04.5 (kernel 7.0.0-44). The usual desktop apps (browser, IDE) were running, the same for every measurement.
- API: Node 22.23.5 (mise), started with `npm start`.
- Database: MySQL 8.4.13 in Docker (port 3309). Production-sized data from `SEED_PRODUCTS=20000 npm run db:reset`: 2,000 owners, 20,000 products, 1,004,255 sales.
- Frontend: production build (`npm run build && npm run preview`, http://localhost:4173). Measured in headless Chrome 154 through the Chrome DevTools Protocol, with a script kept outside the repo.
- During measurements no other dashboard tab was open, and nothing else called the API.
- Code: the starter as received (commit `7150b36`). Only `mise.toml` and the lockfile's registry URLs differ from the initial commit.

## Baseline (before any change), 2026-12-01

| Measurement | Result |
|---|---|
| `GET /api/dashboard`, 3 runs after one warm-up | 8.53 s, 8.37 s, 8.06 s, **median 8.37 s** (the first request after start took 9.61 s) |
| Response size | **19,283,764 B (19.3 MB)**, 20,000 products |
| Five loads at the same time | **31.5–32.3 s each**, median 32.0 s (an earlier run: 30.6–32.4 s) |
| `/health` during those five loads | median 6.8 ms, p90 17 ms, max 210 ms (4.4 ms when idle) |
| Dashboard appears in the browser, 3 cold loads | 11.54 s, 10.47 s, 10.45 s, **median 10.5 s** |
| … of which waiting for the API | 9.18 s, 8.09 s, 8.09 s; 19,283,996 B transferred per load |
| … of which browser work after the response | about 2.3 s, including two long tasks of about 1.0 s and 1.15 s |
| Main thread per load | script 1.04 s, layout 0.73 s, style 0.21 s |
| DOM after load | **140,023 elements** (260,044 nodes including text nodes), JS heap 49.8 MB |
| Opening a row (click to next paint), 3 rows | 416 ms, 328 ms, 320 ms, **median 328 ms** |
| Tab left idle for 60 s | **4 full reloads, 77.1 MB**, each 8.1–8.9 s on the server |

README's table (5.8 s, 19.3 MB, 6.8 s) comes from another machine. Only our own before and after numbers are compared.

### How the numbers were taken

- **API time and size:** `curl -s -o /dev/null -w '%{time_total}s %{size_download}B\n' http://localhost:4000/api/dashboard`, one warm-up and then 3 runs.
- **Five at once:** `seq 5 | xargs -P5 -I{} curl -s -o /dev/null -w '%{time_total}s\n' http://localhost:4000/api/dashboard`. Meanwhile a small Node script requested `/health` every 500 ms.
- **Browser:** headless Chrome through the DevTools Protocol, cache disabled, 1366×768 window. All browser timings start at navigation start.
  - "Dashboard appears" is the first frame painted after the product rows are inserted (a MutationObserver plus two `requestAnimationFrame` callbacks).
  - Long tasks come from the Long Tasks API. The main-thread split and node counts come from `Performance.getMetrics`, and elements from `document.getElementsByTagName('*')`.
  - Opening a row is the Event Timing duration of the click interaction, using trusted mouse events on the first three rows.
  - The idle tab counts the `/api/dashboard` requests started within 60 s after the clicks, using the Network domain.
- **Data check:** the fresh response equals `../baseline-dashboard.json` (saved outside the repo, used later to compare data), apart from `updatedAt`.

### Notes

- Earlier numbers from setup were discarded. The API then ran on WebStorm's bundled Node 24, and a dev-server tab reloaded the dashboard every 15 s in the background: the API had used 10.5 min of CPU in 30 min.

## Findings (investigation, before any change)

**Main bottleneck.** The API does far more work than the page needs, and the page asks for all of it again every 15 s.
- One request runs 20,002 queries. The per-product owner lookups (N+1) take about 61% of the 8.4 s, and the owner product count, which grows with owners × products, takes about 31%. Together that is about 92%, and it is mostly CPU in Node (Sequelize), not MySQL.
- The response is 19.3 MB. About 66% of it is never shown, and another 20% is shown only after a click.
- The browser then needs about 2.4 s to render 20,000 rows, though the team mostly looks at the first screen.

### Where one API request spends its time

Temporary `performance.now()` timers in `getDashboard()` (not committed), median of 3 requests after a warm-up:

| Part | Time | Share |
|---|---|---|
| Owner queries: `await product.getOwner()` for each of the 20,000 products | 5.04 s | 61% |
| Owner product counts: `products.filter(…)` once per owner, 2,000 × 20,000 = 40 M checks | 2.56 s | 31% |
| Sales totals for all products (`SUM … GROUP BY` over 1,004,255 sales) | 0.41 s | 5% |
| Loading all products, all columns | 0.13 s | 1.5% |
| JSON serialization of the result | 0.08 s | 1% |
| Building the response rows | 0.05 s | 0.7% |
| **Total in `getDashboard()`** | **8.28 s** | |

- **Queries per request** (`SQL_LOG=1`): 20,002 in total:
  - 1 products query;
  - 1 sales aggregate;
  - 20,000 × `SELECT … FROM owners WHERE id = ?`, one per product, each also fetching the unused `notes`.
- **Time inside MySQL** (`performance_schema.events_statements_summary_by_digest`, one request):
  - the 20,000 owner lookups take only 1.07 s (53 µs each);
  - the sales aggregate takes 0.40 s (1,004,255 rows examined, one temporary table);
  - the products query takes 42 ms (20,000 rows sorted).

  That is about 1.5 s of the 8.4 s; the rest is spent in Node.
- **CPU profile** (inspector protocol, one request of 8.7 s):

  | Where | Share |
  |---|---|
  | Sequelize | 36% |
  | Idle, waiting for MySQL | 25% |
  | App code, mostly the inlined `filter` loop | 15% |
  | lodash and other packages | 8% |
  | mysql2 | 4% |
  | Garbage collection | 3% |

  The top function is Sequelize's attribute getter `Model.get` (1.26 s), which the `filter` calls about 40 M times through `p.ownerId`. So the owner lookups cost mostly per-query ORM and driver work plus round trips, and the count costs CPU.
- **Query plans** (`EXPLAIN` / `EXPLAIN ANALYZE`):
  - products: `type: ALL`, `Using filesort`. A full scan plus an in-memory sort of 20,000 rows, about 30 ms.
  - sales: `type: ALL`, `Using temporary`. A full scan of 1 M sales into a temporary table, about 445 ms, on every request.
  - owner: `type: const` on the primary key. The row is read during optimization ("Rows fetched before execution"), and the whole statement takes 53 µs on average inside MySQL. The query is as fast as it can be; the cost is the 20,000 calls, which a slow query log would never show.
  - Only primary keys exist. There is no index on `sales.product_id` or `products.owner_id`, which would matter only for queries that read a subset.

### Where the 19.3 MB go

Measured with `jq` on the saved response, as the bytes that disappear when a field is deleted:

| Part | Size | Share | Shown on the page |
|---|---|---|---|
| Product `description` | 7.62 MB | 39.5% | never |
| Owner `notes` | 4.30 MB | 22.3% | never |
| Product `createdAt` | 0.78 MB | 4.0% | never |
| Other owner fields | 3.94 MB | 20.4% | only in an open row |
| What the table shows (all 20,000 rows) | 2.64 MB | 13.7% | yes |

Each of the 2,000 owners is sent about 10 times, once per product.

### Browser

- After the 19.3 MB arrive, the main thread is blocked for about 2.4 s in two long tasks (from a DevTools trace):
  - about 1.25 s of JavaScript, while React renders 20,000 rows and creates the DOM. `JSON.parse` of the body is only 67 ms of that;
  - about 1.16 s of rendering 140,023 elements: layout 710 ms, style 211 ms, pre-paint 156 ms, paint 49 ms.
- Opening a row takes 320–450 ms:
  - every row re-renders, about 100 ms of script. `App` passes a new `onToggle` to each of the 20,000 rows, and the rows are not memoized;
  - the whole table is laid out again: about 125 ms layout and 117 ms pre-paint.

  Even moving the mouse over the table produces frames of 56–104 ms (Event Timing).
- The 15-second reload repeats everything. An idle tab downloaded 77 MB in a minute, and each reload costs the server about 8.5 s, so one open tab keeps the API busy more than half the time.

### Several users at once

Five loads at once took 31.5–32.3 s each, while `/health` stayed fast (median 6.8 ms). One request needs about 6.5 s of CPU: 8.7 s minus 2.2 s spent waiting. Five of them on Node's single JavaScript thread need about 32.5 s, which is exactly what was measured. No single call blocks the server; the work per request is simply too large, and concurrent requests queue behind each other.

### Why it only shows with production data

| Cost | How it grows | Default seed (500 products) | Production (20,000 products) |
|---|---|---|---|
| Owner queries | linearly with products | 500 | 20,000 |
| Owner count checks | owners × products; with one owner per 10 products, that is quadratic | 50 × 500 = 25,000 | 2,000 × 20,000 = 40,000,000 (1,600×) |
| Payload | linearly | 0.5 MB (README; the data is deterministic) | 19.3 MB |
| DOM | linearly | — | 140,023 elements |

The 15-second reload multiplies all of it by the time the tab stays open.

### How the investigation was done

- **Query count:** `SQL_LOG=1 npm start`, one request, counting the `Executing` lines grouped by statement.
- **Timers:** temporary `performance.now()` calls around each part of `getDashboard()`, 3 requests after a warm-up. The file was restored with `git checkout` afterwards.
- **CPU profile:** the API started with `node --inspect`, and one request recorded through the inspector protocol (`Profiler.start`/`stop`, 250 µs sampling). The `.cpuprofile` file can be opened in Chrome DevTools.
- **MySQL:** as root, `TRUNCATE performance_schema.events_statements_summary_by_digest`, one request, then a read of the digest table. `EXPLAIN` and `EXPLAIN ANALYZE` ran on the statements copied from the SQL log.
- **Payload:** `jq` on `../baseline-dashboard.json`, comparing the size with and without each field.
- **Browser:** a CDP trace of one load and one row click, summarized as self time per trace event inside each long task. `JSON.parse` was timed separately in the page.

## Decisions (approved before implementation)

Based on the findings above. D6 and D7 follow from D1 and D2.

### What changes

- **D1. Pagination, 50 products per page.** Sorted by name, then id, as today. Previous/Next buttons and "Page X of Y"; the status line keeps the total number of products. A page change loads the new page at once, and a late response for a page the user has left is ignored.
  - Why: rendering 20,000 rows blocks the browser for about 2.4 s however fast the API is, while the team mostly looks at the first screen (README). One page also limits the server work and the payload of every load and reload, and opening a row re-renders 50 rows instead of 20,000.
  - Accepted: there is no single long list any more. Browser find (Ctrl+F) searches only the current page, and rows can move between pages when products are added or renamed.
- **D2. Owner details load through a separate request when a row is opened.** List rows carry only `ownerId`. The open row shows a loading state, or the error if the request fails. While the row stays open, its details reload with the 15-second refresh, as they do today.
  - Why: building the owner of every row is the main bottleneck (61% of the request for the owner queries, 31% for the counts), while the team opens a handful of rows a day (README).
  - Accepted: a short wait after a click, and one more endpoint to validate.
- **D3. Only the fields the page shows are sent.** Products without `description` and `createdAt`, owners without `notes`. The queries select only the columns they need.
  - Why: 66% of the 19.3 MB is never shown.
- **D4. The reload stays at 15 seconds, for the current page and the open owner only.** The next reload starts 15 s after the previous one has finished, so reloads never overlap. Reloads pause while the tab is hidden, and one runs at once when the tab becomes visible again.
  - Why: the reload keeps the numbers current (README), so it stays. `setInterval` in `frontend/src/App.jsx` starts a new reload every 15 s even while the previous one is still running; MDN recommends a recursive `setTimeout` when the work can take longer than the interval. Around ten people keep the dashboard open during working hours (README), and a dashboard doesn't need to poll while it isn't visible (MDN, Page Visibility API).
  - Accepted: when a hidden tab becomes visible, its numbers are stale until that reload returns.
- **D5. `GET /api/dashboard` changes in place.** Query parameters `page` (default 1) and `pageSize` (default 50, at most 100). The response becomes `{ updatedAt, page, pageSize, total, products }`, with `ownerId` instead of the `owner` object. A new `GET /api/owners/:id` returns the owner details with the product count. Invalid input returns 400 through the existing `HttpError` and `errorHandler`; an unknown owner returns 404.
  - Why: D1 and D2 need it. No other client uses the endpoint, so the old all-products response is not kept.
- **D6. Three queries per page, two per opened row.** A page runs the page of products, the total count, and the sales totals of those products only. The owner request runs the owner by primary key and the count of their products.
  - Why: no owner queries or counting remain in the list. The 20,000 owner queries and the 40 M checks leave every load, and the sales of 50 products are summed instead of all 1,004,255 sales.
  - Accepted: the product count moves from JavaScript to SQL; D8 checks it for all 2,000 owners.
- **D7. An index on `sales(product_id)`,** in a new migration with a `down`. Indexes on `products(name, id)` and `products(owner_id)` are added only if `EXPLAIN` on the new queries shows a need.
  - Why: without an index, MySQL reads the whole table to find one page's sales; with it, about 2,500 rows (50 products × about 50 sales).
  - Accepted: more disk space and slightly slower inserts (about 1,400 sales a day). InnoDB adds a secondary index in place, and the table stays readable and writable meanwhile.
  - Decided after step 3, on its `EXPLAIN` results: `products(name, id)` is added (step 3b); `products(owner_id)` is not.
- **D8. An automated data comparison, plus manual checks in the browser.** A Node script in `backend/scripts/`, without new dependencies, rebuilds the full list from all pages and every owner from the owner endpoint. It compares them with `../baseline-dashboard.json` (order, product fields, sales, owner fields, product counts), lists the differences, and exits with an error if there are any. In the browser: formatting, opening and closing rows, one open row at a time, reloads, paging, the hidden-tab pause, and the default seed.
  - Why: README requirement 6; 20,000 products and 2,000 owners can't be checked by eye. The seed is deterministic, including dates (`backend/scripts/seed.js`), so the baseline stays valid after `db:reset`.
- **README:** "How the dashboard works" and "Endpoints" are updated at the end to describe the new behavior. "Your task" and "Known issues" stay as they are.

### Order of implementation

One commit per step. Each step is measured under the baseline conditions and checked before the next one starts.

| Step | Decisions | Change | Expected, from the findings |
|---|---|---|---|
| 1 | D6 (interim) | In the current endpoint: one query for the owners and one pass over the products for the counts. The response stays the same | About 92% less API time; still 19.3 MB |
| 2 | D2, D3, D5, D6 | `GET /api/owners/:id`; owner details load on click; the list drops the owner objects and the unused fields | 19.3 MB → about 3 MB |
| 3 | D1, D5, D6, D7 | Pagination; sales for the page only; the `sales(product_id)` index | 50 rows and a few KB per load |
| 4 | D4 | The next reload waits for the previous one; reloads pause while the tab is hidden | No overlapping reloads, none while hidden |

- Step 2 replaces step 1's code. Step 1 exists to measure the main fix on its own: its response must equal the baseline apart from `updatedAt` (a `jq` diff).
- The D8 script gets its own commit before step 2. From step 2 on, the script and the manual checks run after every step.
- README is updated after step 4.

### Considered, not chosen

- **All products in one list, rendering only the visible rows:** every reload would still send about 3 MB and sum all 1 M sales, browser find would still miss rows off screen, and it needs a library or custom code.
- **Owner details sent with every page:** opening a row would stay instant, but every reload would carry owner data that is rarely opened.
- **Keeping the old all-products response:** no client needs it.
- **Caching the full response on the server:** hides the cost instead of removing it, serves older data, and needs invalidation.
- **gzip compression:** after D1 and D3 a page is a few KB, and it adds a dependency.
- **`React.memo` for the rows:** matters only with thousands of rows on the page.
- **More Node processes or worker threads:** spread the wasted work over more cores instead of removing it.
- **Keyset pagination:** avoids reading the skipped rows of deep pages but makes "Page X of Y" harder; not needed at 20,000 rows.
- **A longer reload interval:** changes the documented behavior.

## Results by step

Each step is measured like the baseline (same data, Node 22, production build, no other dashboard tab, the same commands), and its data is checked before the next step starts.

### Step 1: one owners query and a single-pass count (D6, interim)

**Change** (`backend/src/services/dashboard.service.js`): the owners of all products are loaded with one query (`WHERE id IN (…)`) instead of one `getOwner()` per product, and the products per owner are counted in one pass over the products instead of one `filter` over all products per owner.

**Data check:** the response is byte-for-byte identical to `../baseline-dashboard.json` apart from `updatedAt`.

| Measurement | Baseline | Step 1 |
|---|---|---|
| `GET /api/dashboard`, median of 3 after a warm-up | 8.37 s | **0.70 s** (0.74, 0.70, 0.69 s; first request after start 0.80 s) |
| Response size | 19,283,764 B | 19,283,764 B |
| Queries per request | 20,002 | **3**: products, sales, owners |
| Time inside MySQL, one request | about 1.5 s | about 0.47 s: sales 410 ms, products 58 ms, owners 3.7 ms |
| Node CPU per request (CPU profile, time not idle) | about 6.5 s | about 0.3 s |
| Five loads at the same time | 31.5–32.3 s each | **1.67–1.86 s each** (two more runs: 1.07–1.80 s, 0.97–1.64 s) |
| `/health` during those five loads, every 500 ms | median 6.8 ms, max 210 ms | 318, 328, 426 ms (only 3 checks; see below) |
| Dashboard appears in the browser, 3 cold loads | median 10.5 s | **median 3.76 s** (3.20, 3.90, 3.76 s) |
| … of which waiting for the API | 9.18, 8.09, 8.09 s | 0.78, 0.72, 0.74 s |
| … of which browser work after the response | about 2.2 s each | 2.2, 3.0, 2.8 s (see below) |
| DOM after load | 140,023 elements | 140,023 elements |
| Opening a row, 3 rows | median 328 ms | median 320 ms (432, 320, 304 ms) |
| Tab left idle for 60 s | 4 reloads, 77.1 MB; 8.1–8.9 s each on the server | 4 reloads, 77.1 MB; 0.74–0.94 s each on the server |

What it shows:

- The two loops were the main bottleneck: removing them cut the API time by 92% (expected: about 92%) and the queries from 20,002 to 3. Five loads at once take under 2 s each instead of 32 s.
- The biggest remaining part is the sales sum: 410 ms of the 0.70 s, a full scan of all 1,004,255 sales on every request. Step 3 limits it to one page and adds the index (D6, D7).
- The payload and the browser are unchanged, as expected: 19.3 MB, 20,000 rendered rows, and about 320 ms to open a row. Steps 2 and 3 address them.
- `/health` is slower under load than at baseline. A request now does about 0.3 s of CPU work in a few long pieces, where before 6.5 s were split into small pieces by 20,000 awaits. Sampled every 25 ms during one request, `/health` took median 2.5 ms, p90 138 ms, max 167 ms; sampled every 50 ms during five loads at once, median 166 ms, p90 446 ms, max 559 ms. The CPU profile's biggest pieces are serializing the 19.3 MB (95 ms) and building Sequelize objects for 20,000 products and 2,000 owners (94 ms). Steps 2 and 3 shrink both.
- Browser loads 2 and 3 spent 0.6–0.7 s more in script than load 1 (first long task 1.76 s and 1.63 s instead of 1.04 s), with the same frontend and bytes; load 1 matches the baseline. Not investigated further, because step 3 removes this rendering work.

Measured with the baseline commands. Queries and MySQL time come from `performance_schema` for one request (statements from my own MySQL client and connection set-up left out); the CPU profile was recorded through the inspector, as in the findings. `/health` was also sampled every 25–50 ms to see how long the event loop is blocked.

### Data comparison script (D8)

`backend/scripts/compare-with-baseline.js` compares what the API serves with the saved baseline, without new dependencies. It reads every product (page by page once the API is paginated) and every owner (from `GET /api/owners/:id` once it exists, until then from the product rows). It compares the fields the page shows: the order of the products, name, category, price, stock, units sold, revenue and owner, and each owner's name, company, email, phone, city, owner since and product count. It lists the differences and exits with code 1 if there are any.

Run it from `backend/` while the API is running: `node scripts/compare-with-baseline.js ../../baseline-dashboard.json`

How the script itself was checked:
- Against the current API (after step 1): no differences for 20,000 products and 2,000 owners, in about 1.2 s.
- Against a copy of the baseline with four deliberate changes (one stock value, two products swapped, one owner's product count, one owner copy with another email): it reported exactly those four and exited with code 1.
- Against a throwaway mock of the planned API (pages and an owner endpoint, served from the baseline file): no differences. With page 3 repeating page 4, it reported the 100 duplicated and the 100 missing products; with one wrong product count, it reported that owner.

### Step 2: owner details on click, only the shown fields (D2, D3, D5)

**Changes:**
- `backend/src/services/dashboard.service.js`: the list selects only `id`, `owner_id`, `name`, `category`, `price_cents` and `stock`, as plain rows, and each product carries `ownerId` instead of its owner. No owner queries or counting remain in the list. New `getOwner(id)`: the owner by primary key, without `notes`, plus a count of their products.
- `backend/src/controllers/dashboard.controller.js`, `backend/src/router/index.js`: new `GET /api/owners/:id`. An id that isn't a positive integer returns 400, an unknown owner 404.
- `frontend/src/OwnerDetails.jsx` (new), `ProductRow.jsx`, `App.jsx`: the open row loads its owner when it opens and again after each 15-second reload of the list. It shows "Loading..." until the first answer and "Error: …" if the request fails; closing the row aborts its request.

**Checks:**
- Data: the comparison script found no differences for 20,000 products and 2,000 owners (owners through the new endpoint).
- API: bad ids (`abc`, `0`, `-1`, `1.5`, `007`, `12345678901`) return 400 "Owner id must be a positive integer"; an unknown owner (`99999`) returns 404 "Owner not found".
- Browser (headless Chrome, scripted clicks): 13 of 13 checks passed. Every row's text matches the baseline in order and formatting. Rows open, close and switch, with one open row at a time, and the owner details match the baseline. With the first owner request delayed by 800 ms, a fast second click shows only the second owner. A failed owner request shows "Error: Request failed with status 500". An open row reloads its owner after the 15-second reload without showing "Loading..." again. Screenshots of an open row and of the error state were checked by eye.
- Default seed: after `npm run db:reset`, the first product and owner 31 match README's example response (apart from the removed fields), and the 13 browser checks passed on 500 products. After `SEED_PRODUCTS=20000 npm run db:reset`, the comparison script again found no differences.

| Measurement | Baseline | Step 1 | Step 2 |
|---|---|---|---|
| `GET /api/dashboard`, median of 3 after a warm-up | 8.37 s | 0.70 s | **0.47 s** (0.48, 0.47, 0.47 s) |
| Response size | 19,283,764 B | 19,283,764 B | **2,932,437 B** (85% less) |
| Queries per list request | 20,002 | 3 | **2**: products, sales |
| Time inside MySQL, one list request | about 1.5 s | about 0.47 s | about 0.43 s: sales 418 ms, products 15 ms |
| Node CPU per list request (CPU profile) | about 6.5 s | about 0.3 s | **about 0.07 s** |
| `GET /api/owners/:id`, 50 owners one after another | | | median 4.3 ms, max 7.0 ms; 2 queries |
| Five loads at the same time | 31.5–32.3 s each | 1.67–1.86 s each | **0.56–0.84 s each** (two more runs: 0.53–0.79 s, 0.52–0.77 s) |
| `/health` during those five loads, every 500 ms | median 6.8 ms, max 210 ms | 318, 328, 426 ms | 46 ms (one check; see below) |
| Dashboard appears in the browser, 3 cold loads | median 10.5 s | median 3.76 s | **median 2.68 s** (2.61, 2.78, 2.68 s) |
| … of which waiting for the API | 9.18, 8.09, 8.09 s | 0.78, 0.72, 0.74 s | 0.51, 0.51, 0.48 s |
| … of which browser work after the response | about 2.2 s | 2.2, 3.0, 2.8 s | 2.0, 2.2, 2.1 s |
| DOM after load; JS heap | 140,023 elements; 49.8 MB | 140,023; 49.8 MB | 140,023; 34 MB |
| Opening a row: click to the next paint, 3 rows | median 328 ms (owner shown) | median 320 ms (owner shown) | **median 456 ms** (456, 456, 408 ms; shows "Loading...") |
| Opening a row: click until the owner is shown | 328 ms | 320 ms | **549–674 ms** (4 rows) |
| Tab left idle for 60 s | 4 reloads, 77.1 MB | 4 reloads, 77.1 MB | 4 reloads, **11.7 MB**; 0.49–0.59 s each on the server |

What it shows:

- The response is 85% smaller (expected: about 3 MB), and so is every reload: an idle tab now downloads 11.7 MB a minute instead of 77 MB. The browser parses the body in 8 ms instead of 67 ms, and its JS heap went from 49.8 to 34 MB.
- The list no longer touches owners: 2 queries and about 74 ms of Node CPU (JSON 11 ms, Sequelize 10 ms). Most of the 0.47 s is waiting for the sales sum (418 ms over all 1,004,255 sales), which step 3 limits to one page.
- An owner request takes about 4 ms. Its product count scans all 20,000 products (`EXPLAIN`: `type: ALL`, 3–4 ms in MySQL), which is the input for the optional `products(owner_id)` index in step 3 (D7).
- **Opening a row got slower:** the owner appears 0.55–0.67 s after the click, instead of about 0.33 s. A trace of one click shows why: the open row changes twice, first to "Loading..." and then to the details, and each change makes the browser lay out the whole 20,000-row table again (about 250 ms of layout and pre-paint plus 50 ms of paint each time). The owner request itself takes about 5 ms, but its answer waits until the first layout is done. Step 3 shows 50 rows per page, which should remove this cost; it isn't fixed here because no approved change for this step covers it.
- Under five loads at once, `/health` now waits for a database connection, not for the event loop. Probed every 50 ms, a route that doesn't use MySQL (an unknown URL) answered in median 2–3 ms (max 79–115 ms), while `/health` took up to about 0.5 s. Sequelize's pool has 5 connections by default (`config.js` sets none), and five 0.4-second sales sums hold all of them; step 3's per-page sum should release them within milliseconds. During a single request, the event loop is now blocked for at most about 40 ms (step 1: 167 ms).
- The browser still renders 20,000 rows (about 2.1 s after the response), which step 3 changes. The extra script time of browser loads 2 and 3 in step 1 did not appear this time.

Measured with the baseline commands. The click-to-owner times and the browser checks come from a second CDP script kept outside the repo, like the measurement script; it delays or fails owner requests through the DevTools `Fetch` domain. The click breakdown comes from a DevTools trace of one load and one click.

### Step 3: pagination, sales per page, `sales(product_id)` index (D1, D5, D6, D7)

**Changes:**
- `backend/migrations/20261201150000-add-sales-product-id-index.js` (new): an index on `sales(product_id)`; `down` removes it.
- `backend/src/controllers/dashboard.controller.js`: `GET /api/dashboard` takes `page` (default 1) and `pageSize` (default 50, at most 100); any other value returns 400. The owner id goes through the same check.
- `backend/src/services/dashboard.service.js`: one page of products plus the total (`findAndCountAll`), and the sales sums only for the products on that page. The response is `{ updatedAt, page, pageSize, total, products }`.
- `frontend/src/App.jsx`, `frontend/src/styles.css`: Previous/Next buttons and "Page X of Y" next to the status line, which keeps the total. A page change loads the new page at once, and the 15-second reload reloads the current page. Changing the page aborts the requests of the page left behind, so a late answer is never shown.

**Query plan of the sales sums for the first page** (`EXPLAIN` / `EXPLAIN ANALYZE`):
- before the index: `type: ALL` over 1,000,000 sales and `Using temporary`, 180 ms;
- after: `type: range` on `sales_product_id`, 2,629 rows, no temporary table, 3.8 ms.

Building the index took 1.1 s. Reseeding production data with the index in place took 13.1 s (12.1 s without it).

**Checks:**
- Data: the comparison script (all 200 pages of 100 products, all 2,000 owners) found no differences.
- API: pages 1, 2 and 400, and page 200 with `pageSize=100`, match the baseline order; page 401 is empty and reports the right total. `page=0`, `abc`, `-1`, `1.5`, an empty value, `01`, a repeated `page`, and `pageSize=0`, `101` and `abc` return 400.
- Migration: `npx sequelize-cli db:migrate:undo` removes the index, and `npm run db:migrate` adds it back.
- Browser (headless Chrome, scripted clicks): 20 of 20 checks passed. All 400 pages, reached with Next, match the baseline in order and formatting; Previous is disabled on page 1 and Next on page 400. The step-2 checks still pass: open, close, switch, one open row at a time, the owner details, a fast second click, a failed owner request, and the open row's refresh. The 15-second reload requests the current page. An open row isn't shown on other pages and is open again when its page comes back. With the answer for page 2 delayed by 800 ms and Previous clicked before it arrived, page 1 stayed on screen. A screenshot was checked by eye.
- Default seed: the first product and owner 31 match README's example, and the 20 browser checks passed on 500 products (10 pages). After reseeding production data, the comparison script again found no differences.

| Measurement | Baseline | Step 1 | Step 2 | Step 3 |
|---|---|---|---|---|
| `GET /api/dashboard`, median of 3 after a warm-up | 8.37 s | 0.70 s | 0.47 s | **12 ms** (page 400: 16.5 ms) |
| Response size | 19,283,764 B | 19,283,764 B | 2,932,437 B | **7,389 B** |
| Queries per request | 20,002 | 3 | 2 | 3: page of products, total, sales |
| Time inside MySQL, one request | about 1.5 s | about 0.47 s | about 0.43 s | about 12 ms: products 6.7 ms, sales 3.5 ms, total 2.0 ms |
| Node CPU per request | about 6.5 s | about 0.3 s | about 0.07 s | about 2 ms |
| `GET /api/owners/:id`, 50 owners one after another | | | median 4.3 ms | median 4.1 ms |
| Five loads at the same time | 31.5–32.3 s each | 1.67–1.86 s each | 0.56–0.84 s each | **20–30 ms each** (three runs) |
| `/health` while the API is busy | median 6.8 ms | 318–426 ms | up to about 0.5 s | median 2.7 ms, max 74 ms |
| Dashboard appears in the browser, 3 cold loads | median 10.5 s | median 3.76 s | median 2.68 s | **median 92 ms** (122, 89, 92 ms) |
| … of which waiting for the API | 8.1–9.2 s | 0.72–0.78 s | 0.48–0.51 s | 14–23 ms |
| Long tasks after the response | about 1.0 s and 1.15 s | 1.0–1.8 s and 1.2 s | 0.9–1.0 s and 1.1–1.2 s | none |
| DOM after load; JS heap | 140,023 elements; 49.8 MB | 140,023; 49.8 MB | 140,023; 34 MB | **377 elements; 1.7 MB** |
| Opening a row: click until the owner is shown | 328 ms | 320 ms | 549–674 ms | **41–50 ms** |
| Next page: click until the new rows are shown | | | | 41 ms |
| Tab left idle for 60 s | 4 reloads, 77.1 MB | 4 reloads, 77.1 MB | 4 reloads, 11.7 MB | 4 reloads, **30 KB** |

What it shows:

- A request takes 12 ms instead of 0.47 s (8.37 s at baseline), and the response is 7.4 KB. Five loads at once take 20–30 ms each, and 100 loads sent 5 at a time finished in 0.59 s while `/health` stayed at a median of 2.7 ms, so the connection pool no longer fills up.
- The index turns the sales sums of a page from a scan of all 1,000,000 sales (180 ms) into a range read of about 2,600 rows (3.8 ms). Without it, page 1 took 0.15 s during the migration check.
- The browser shows the dashboard 92 ms after navigation instead of 10.5 s: 377 elements and no long tasks. Opening a row shows the owner after 41–50 ms, which removes the slowdown of step 2; "Loading..." is visible for about 15 ms.
- An idle tab downloads 30 KB a minute instead of 77 MB.
- What remains, as input for the optional indexes of D7: the products page query is now the largest part of a request, a full scan of the 20,000 products plus a sort (`type: ALL`, `Using filesort`): 6.7 ms for page 1 and 11.2 ms for page 400, where all 20,000 rows are sorted. The owner's product count also scans the 20,000 products (3–4 ms), but runs only while a row is open.
- Column widths now follow the 50 rows on the page, so they can shift slightly between pages. Values and formatting are unchanged.

Measured with the baseline commands, with two exceptions. Node CPU per request is the API process's user and system time over 100 page requests (`/proc`); at about 2 ms per request, a CPU profile sampled every 250 µs would be too coarse. Five loads now finish within 30 ms, too fast for a `/health` check every 500 ms, so 100 loads were sent 5 at a time, with `/health` and an unknown route probed every 10 ms.

### Step 3b: index for the sorted pages (D7)

Decided after step 3, on its `EXPLAIN` results: add `products(name, id)`, because the products page query had become the largest part of a request; don't add `products(owner_id)`, because the owner's product count takes 3–4 ms and runs only while a row is open.

**Change:** `backend/migrations/20261201160000-add-products-name-index.js` (new): an index on `products(name, id)`; `down` removes it. No code change.

**Query plan of the products page query** (`EXPLAIN` / `EXPLAIN ANALYZE`):
- page 1, before: `type: ALL` and `Using filesort`, a scan of all 20,000 products, 7.2 ms;
- page 1, after: `type: index` on `products_name_id`, 50 rows and no sort, 0.12 ms;
- deeper pages: pages 1 and 10 use the index, but from page 20 on MySQL's cost estimate prefers the full scan and sort, as before the index (page 400: 12.5 ms, all 20,000 rows sorted).

| Measurement | Step 3 | Step 3b |
|---|---|---|
| `GET /api/dashboard` (page 1), median of 3 | 12.0 ms | **6.7 ms** |
| … products query inside MySQL | 6.7 ms, 20,050 rows examined | 0.25 ms, 50 rows |
| `GET /api/dashboard?page=400`, median of 3 | 16.5 ms | 16.5 ms |

Page 1, the first screen the team mostly looks at (README), now takes about half the time; deep pages are unchanged.

**Checks:** the comparison script found no differences, and `db:migrate:undo` and `db:migrate` remove and add the index (built in 0.07 s).

### Step 4: reloads that wait for each other and pause in hidden tabs (D4)

**Change** (`frontend/src/App.jsx`): the 15-second reload uses `setTimeout` instead of `setInterval`. The next reload is scheduled 15 s after the previous one has finished, and never while another one is running. While the tab is hidden, no reload is scheduled; when it becomes visible again (`visibilitychange`), the page reloads at once. The open owner still reloads with the list.

Measured with a third CDP script, kept outside the repo like the others, with Chrome's default background-tab behavior; first on the step 3 build, then on this one:

| Measurement | Step 3 | Step 4 |
|---|---|---|
| First answer held back for 20 s: list requests started while it was on its way | 1, at 15 s | **0**; the next one started at 35 s, 15 s after the first had finished |
| Status line once the held answer arrived | went back from "updated 3:24:52 PM" to "3:24:37 PM": the older answer overwrote newer data | showed the held answer, then the next one; never older data |
| Tab hidden for 40 s behind a second tab, with a row open: list and owner requests | 3 and 3 | **0 and 0** |
| Tab shown again: first list request, first owner request | none within 3 s (the interval decides) | after **27 ms** and 64 ms |

What it shows:

- The overlap that D4 expected from reading the code is real: with `setInterval`, a slow answer was still on its way when the next reload started, and when it arrived it put older numbers on the screen. Now a reload never starts while another is running.
- A hidden tab no longer reloads at all, and its numbers are current again about 30 ms after the tab is shown, which is the staleness D4 accepted.

**Checks:**
- Browser (headless Chrome, scripted clicks): the 20 checks of step 3 passed, including the 15-second reload of the current page and the open owner.
- Data: the comparison script found no differences.
- Default seed: README's example matches, and the 20 browser checks passed on 500 products. After reseeding production data, the comparison script again found no differences.

The standard measurements didn't change with this step: the dashboard appears after 84 ms (median of 111, 84 and 71 ms), with 377 elements and no long tasks; opening a row takes 24 ms, 16 ms and under 16 ms to the next paint; a visible idle tab reloads 4 times a minute (30 KB); page 1 takes 6.7 ms in the API.

## Before and after

Before: the starter as received (commit `7150b36`), from the baseline above. After: the final code, measured in the final check below with the same commands and conditions.

| Measurement | Before | After |
|---|---|---|
| `GET /api/dashboard`, median of 3 after a warm-up | 8.37 s (every product) | **6.8 ms** (page 1); 17.5 ms for the last page |
| Response size | 19,283,764 B | **7,389 B** |
| Queries per request | 20,002 | **3** |
| Time inside MySQL per request | about 1.5 s | about 5.6 ms |
| Node CPU per request | about 6.5 s | about 2 ms |
| Five loads at the same time | 31.5–32.3 s each | **9–20 ms each** (three runs) |
| `/health` while the API is busy | median 6.8 ms, max 210 ms | median 2.7 ms, max 63 ms (100 loads, 5 at a time) |
| Dashboard appears in the browser, median of 3 cold loads | 10.5 s | **84 ms** (125, 84, 82 ms) |
| … of which waiting for the API | 8.1–9.2 s | 8–15 ms |
| Long tasks after the response | about 1.0 s and 1.15 s | none |
| DOM after load; JS heap | 140,023 elements; 49.8 MB | 377 elements; 1.7 MB |
| Opening a row: click until the owner is shown | 328 ms | **44–49 ms** |
| Visible tab left idle for 60 s | 4 reloads, 77.1 MB | 4 reloads, 30 KB |
| Hidden tab | keeps reloading every 15 s | no reloads; reloads 16 ms after it is shown |

What changed, one commit each (details under "Results by step"):
1. Owners in one query and a single-pass count (interim): 8.37 s → 0.70 s.
2. Owner details on click, only the shown fields: 19.3 MB → 2.9 MB.
3. Pagination, sales per page, `sales(product_id)` index: 0.47 s → 12 ms; the dashboard appears in under 0.1 s.
4. `products(name, id)` index (step 3b): page 1 from 12 ms to 6.7 ms.
5. Reloads that wait for each other and pause in hidden tabs (step 4).

### Final check

On freshly seeded production data (`SEED_PRODUCTS=20000 npm run db:reset`, all 5 migrations up), with the API restarted and the frontend rebuilt from the committed sources:
- the comparison script found no differences for 20,000 products and 2,000 owners;
- the 20 browser checks passed, including all 400 pages, and the reload check found no overlapping reloads and no reloads in a hidden tab;
- invalid `page`, `pageSize` and owner ids return 400, and an unknown owner 404;
- both index migrations undo and apply again; page 1 took 152 ms without them and 7 ms with them;
- with the default seed, README's examples match the API and the 20 browser checks passed on 500 products. After reseeding production data, the comparison script again found no differences.

The "after" column above comes from this run.

## Notes for the review

### Root cause

- **The API did far more work than the page needed.** For every product it loaded the owner with a separate query, one after another: 20,000 queries per load, cheap in MySQL (53 µs each) but expensive in round trips and Sequelize objects. It then counted each owner's products by scanning all products, 40 million checks. These two loops were 92% of the 8.4 s, mostly Node CPU on its single JavaScript thread.
- **It sent and rendered everything.** Each load was 19.3 MB, two thirds of it never shown (descriptions and owner notes) and a fifth only after a click. The browser built 140,023 elements, with about 2.4 s of blocked main thread, although the team mostly looks at the first screen.
- **Every open tab repeated it every 15 seconds**, and the reloads could overlap. One load needed about 6.5 s of CPU, so a few open tabs kept the API busy, and five loads at once took 32 s each.
- **It only showed with production data**, because the owner queries grow with the number of products, the count with owners × products, and the payload and the DOM with the number of products.

### Trade-offs

- **Pagination** (50 per page): the list is no longer one long page. The browser's find searches only the current page, reaching a product far down the alphabet takes paging, rows can move between pages when products are added or renamed, and column widths follow the rows on the page. Deep pages still sort all products (about 17 ms for the last page), because an offset skips rows instead of avoiding them.
- **Owner details on click**: one extra request per opened row (about 4 ms in the API, about 45 ms until the owner is on screen), a loading and an error state, and one more endpoint to validate.
- **A smaller API response**: `description`, the product's `createdAt` and the owner's `notes` are gone, and owners are no longer embedded. That would break other clients of `/api/dashboard`; there are none.
- **Indexes**: more disk space and slightly slower inserts; reseeding production data takes 13–14 s instead of about 12 s. `products(owner_id)` was left out: the owner's product count scans 20,000 rows (3–4 ms), but only for an open row.
- **Reloads**: the interval is now 15 s plus the request time, and a tab that was hidden shows old numbers for a few tens of milliseconds after it is shown again.
- **Order of the steps**: step 1 was replaced by step 2; it was kept to measure the main fix on its own. Step 2 made opening a row slower (about 0.6 s) until pagination in step 3 removed the cost.

### What I would do with more time

- **Search by product name** on the server, to replace the browser's find across pages. It's a new feature, so it needs the team's input first.
- **Keyset pagination** (`WHERE (name, id) > (…)`) if the number of products grows a lot, so that deep pages don't sort the whole table.
- **Automated tests in the repo**: API tests for paging, validation and the owner endpoint, and the browser checks (now scripts outside the repo) as end-to-end tests in CI.
- **Pre-computed sales totals** per product, if sales grow far beyond a million rows; today the sums for a page take about 3.5 ms.
- **Caching unchanged pages** with ETags: `updatedAt` changes on every response, so nothing can be cached yet.
- **Housekeeping**: `backend/package-lock.json` still points to the private registry (206 URLs), and the comparison script still supports the old response shapes, which are no longer needed.
- **Differently**: I would do pagination before loading owners on click, which would have avoided the temporary slowdown of step 2.

## Sources

- curl write-out variables: https://curl.se/docs/manpage.html#-w
- Chrome DevTools Protocol (Network, Page, Runtime, Input, Performance, Tracing, Fetch): https://chromedevtools.github.io/devtools-protocol/
- Long Tasks API: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming
- Event Timing API: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming
- React StrictMode, which explains why the dev server sends the first request twice: https://react.dev/reference/react/StrictMode
- Testing the production build locally with `vite preview`: https://vite.dev/guide/static-deploy.html#testing-the-app-locally
- Sequelize logging option (used through `SQL_LOG`): https://sequelize.org/docs/v6/getting-started/#logging
- MySQL `EXPLAIN` output: https://dev.mysql.com/doc/refman/8.4/en/explain-output.html
- MySQL `EXPLAIN ANALYZE`: https://dev.mysql.com/doc/refman/8.4/en/explain.html#explain-analyze
- MySQL statement summary tables (performance_schema): https://dev.mysql.com/doc/refman/8.4/en/performance-schema-statement-summary-tables.html
- Debugging Node.js with `--inspect`: https://nodejs.org/en/learn/getting-started/debugging
- V8 Profiler domain of the inspector protocol: https://chromedevtools.github.io/devtools-protocol/v8/Profiler/
- Chrome DevTools Performance panel: https://developer.chrome.com/docs/devtools/performance
- Page Visibility API, including the use case of a dashboard that stops polling while hidden (D4): https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API
- `setInterval` when the work can take longer than the interval; recursive `setTimeout` instead (D4): https://developer.mozilla.org/en-US/docs/Web/API/Window/setInterval#ensure_that_execution_duration_is_shorter_than_interval_frequency
- How MySQL uses indexes (D7): https://dev.mysql.com/doc/refman/8.4/en/mysql-indexes.html
- InnoDB online DDL, adding a secondary index (D7): https://dev.mysql.com/doc/refman/8.4/en/innodb-online-ddl-operations.html#online-ddl-index-operations
- Sequelize: an array in `where` becomes `IN` (step 1 owners query): https://sequelize.org/docs/v6/core-concepts/model-querying-basics/#shorthand-syntax-for-opin
- React, fetching data in an Effect: the cleanup aborts or ignores the previous request (step 2, `OwnerDetails`): https://react.dev/learn/synchronizing-with-effects#fetching-data
- Express, errors thrown in async handlers reach the error-handling middleware (step 2, `HttpError` in the owner handler): https://expressjs.com/en/guide/error-handling.html
- Sequelize connection pool (`pool` option): https://sequelize.org/docs/v6/other-topics/connection-pool/. The default of 5 connections is set in `node_modules/sequelize/lib/dialects/abstract/connection-manager.js` (Sequelize 6.37.8); the docs show 5 only as an example.
- Sequelize `limit` and `offset` for pagination (step 3): https://sequelize.org/docs/v6/core-concepts/model-querying-basics/#limits-and-pagination
- Sequelize `findAndCountAll`, the page's rows plus the total count (step 3): https://sequelize.org/docs/v6/core-concepts/model-querying-finders/#findandcountall
- Sequelize migrations with `up` and `down`, `db:migrate:undo` (step 3): https://sequelize.org/docs/v6/other-topics/migrations/
- Sequelize `queryInterface.addIndex` (and `removeIndex`) (step 3): https://sequelize.org/api/v6/class/src/dialects/abstract/query-interface.js~queryinterface#instance-method-addIndex
- MySQL `LIMIT` with `ORDER BY`; with a filesort, most or all matching rows are still sorted (step 3, products page query): https://dev.mysql.com/doc/refman/8.4/en/limit-optimization.html
