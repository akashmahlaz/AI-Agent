# Performance budgets

lovecode has to stay small and fast, so the numbers are written down in
[`budgets.json`](../budgets.json) and checked on every push and pull request
to main by [`.github/workflows/budgets.yml`](../.github/workflows/budgets.yml).
A change that goes over a budget fails the build, with a table that shows
what grew and by how much.

## What is checked

| Area | Script | What it measures |
|---|---|---|
| Web build | `scripts/perf/web-size.mjs` | Main script (the one the shell loads on every page), main CSS, largest chunk, total JS and CSS (gzip), whole `dist/client` |
| Server build | `scripts/perf/server-size.mjs` | Release binary size |
| Server under load | `scripts/perf/load.mjs` | Idle memory; memory per open keep-alive connection (2,000 open); memory per open SSE stream (2,000 viewers of one live run); memory per viewer of one workspace's live channel (2,000 viewers) and how long one event takes to reach them all; requests per second and p50/p95 for `/healthz`, `/readyz`, `/auth/me`, `/agent/conversations` at 64 connections; a burst of 2,000 connections; memory after all of it |
| First page load | `scripts/perf/pages.mjs` | `/` and `/chat` in headless Chrome, empty cache, emulated Fast 4G: bytes downloaded, requests, first and largest contentful paint, JS heap, script time (best of three) |

The load test needs no paid service. It uses Node's own HTTP client on a few
worker threads, a mock model (`scripts/perf/mock-llm.mjs`) that streams a slow
answer so a run stays open, and a server started on a fresh Postgres by
`scripts/perf/serve.sh`. Memory is read from `/proc`, so it runs on Linux.

## Budgets (measured 2026-12-26, 4-core Linux)

| Budget | Measured | Limit |
|---|---|---|
| Main script | 230.3 KB (77.4 KB gzip) | 239 KB (80 KB gzip) |
| Main CSS | 38.3 KB (9.1 KB gzip) | 40 KB (9.8 KB gzip) |
| Largest chunk (code editor) | 326.6 KB (103 KB gzip) | 337 KB (107 KB gzip) |
| All JS, gzip | 1.26 MB | 1.32 MB |
| Server binary | 30.7 MB | 32.0 MB (raised Dec 26 when the governance, environments and account work were joined, measured together at 30.7 MB. The account work added 1.0 MB: the status checker and its incidents, the public forms with their limits and tickets, account export and closing with a way back, and the settings and palette endpoints. The environments work added 2.1 MB: environments in the runner with the setup proxy and relay, run checkpoints and recovery, automations and their webhook receivers, the integrations gate and signed outbound webhooks, repository access, the notice emails and web push with its own encryption, about 45 endpoints and no new dependencies. Before that, the governance work: enforced policies with approvals, company keys with failover across providers, hours metering with group budgets and invoices kept as records, compliance requests, legal holds and exports with a small ZIP writer, support tickets with inbound email, and the runner pools' register and heartbeat, about 70 endpoints, 2.2 MB. Earlier: the agents and admin work; the audit log reader and stream, API tokens, the email outbox with Resend and its templates, security settings with two-step sign-in and alerts, and single sign-on with DNS checks, about 60 endpoints, added 4.1 MB) |
| Server idle memory | 12 MB | 19 MB |
| Memory per open connection | 12 KB | 24 KB |
| Memory per open SSE stream | 30–38 KB | 64 KB |
| Memory per viewer of a workspace's live channel (2,000 viewers) | 17 KB; one event reached all 2,000 in 28 ms | 64 KB; ≤ 2 s |
| `/healthz` | 50k req/s, p95 2.4 ms | ≥ 20k req/s, p95 ≤ 8 ms |
| `/auth/me` | 19k req/s, p95 6.4 ms | ≥ 7k req/s, p95 ≤ 20 ms |
| `/agent/conversations` | 12k req/s, p95 7.9 ms | ≥ 4.5k req/s, p95 ≤ 25 ms |
| Memory after the whole load test | 142 MB | 191 MB |
| `/` first load | 141 KB, LCP 1.0 s | 151 KB, LCP 2.0 s |
| `/chat` first load | 207 KB, LCP 1.2 s | 220 KB, LCP 2.2 s |

Sizes use 1 KB = 1024 bytes. Speed limits are looser than sizes, because CI
machines are noisy; sizes and memory are tight, because they don't vary.

## Run it locally

```sh
# build both, as CI does
(cd web && npm ci && npm run build)
(cd server && cargo build --release --locked)

# sizes only, no database needed
node scripts/perf/web-size.mjs
node scripts/perf/server-size.mjs

# everything: needs a Postgres database (it gets migrated) and, for the page
# loads, puppeteer-core in some folder plus a Chrome
npm i --prefix /tmp/perf-deps puppeteer-core@26.3.0
DATABASE_URL=postgres://postgres@localhost:5432/lovecode_perf \
PERF_DEPS=/tmp/perf-deps CHROME_PATH=/usr/bin/google-chrome \
  scripts/perf/run-all.sh
```

`scripts/perf/serve.sh start|stop` starts and stops the mock model and the
server on port 8099 on their own (logs in `/tmp/lovecode-perf`). Useful
settings: `SERVER_BIN`, `PERF_PORT`, `LOAD_SECONDS`, `STREAMS`,
`IDLE_CONNECTIONS`, `BURST_CONNECTIONS`, `PERF_VERBOSE=1` (lists every file a
page downloaded), `PERF_OUT=file.json` (keeps the numbers).

## Raising a budget on purpose

1. Run the check and look at what grew. For the web app, `PERF_VERBOSE=1 node
   scripts/perf/pages.mjs` lists the files a page loads; anything that only
   one page needs should load with that page (a lazy import), not in the main
   script.
2. If the growth is worth it, change the number in `budgets.json` in the same
   commit, update its `measured` value, and say why in the commit message.
   Keep the margin small (about 5% for sizes), so the next growth is noticed.
3. Never raise a memory budget to hide a leak: if memory per connection or
   per stream grows, find what each connection now keeps.

## Fixes found while setting the budgets

- **Server: about 90 KB of memory per connection, gone.** `axum::serve` was
  given the `Router` itself, and for that axum rebuilds the whole route table
  (70+ routes) for every new connection. `app.into_make_service()` builds it
  once. Per open connection: 176 KB → 12 KB. 2,000 SSE viewers of one run:
  723 MB → 97 MB of server memory, and they connect in about 2 s instead of 3.
  Memory after the load test: 713 MB → 142 MB.
- **Web: the blog's posts no longer load on every page.** The blog list's
  `?topic=` check and the post page's loader pulled every post's metadata into
  the main script. The topics now live in `blog/topics.ts`, and the post
  loader imports the posts lazily. Main script: 234.4 KB → 230.3 KB
  (79.2 → 77.4 KB gzip).
- Already in place and checked against the Cargo book: the release profile
  uses `lto = "fat"`, `codegen-units = 1` and `strip = "symbols"`.
  `panic = "abort"` was left out on purpose: with it, one panicking request
  would stop the whole server instead of only that request.
