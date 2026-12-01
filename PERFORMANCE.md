# Performance notes

Measurements, findings, decisions and sources for the dashboard performance task (README, "Your task").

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

## Sources

- curl write-out variables: https://curl.se/docs/manpage.html#-w
- Chrome DevTools Protocol (Network, Page, Runtime, Input, Performance, Tracing): https://chromedevtools.github.io/devtools-protocol/
- Long Tasks API: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming
- Event Timing API: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming
- React StrictMode, which explains why the dev server sends the first request twice: https://react.dev/reference/react/StrictMode
- Testing the production build locally with `vite preview`: https://vite.dev/guide/static-deploy.html#testing-the-app-locally
