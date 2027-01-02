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

## Budgets (measured 2026-12-30 by GitHub's own runner)

Each number and its limit is in [`budgets.json`](../budgets.json). Until
December 30 they came from a faster machine of our own; the runner is about
three times slower at requests per second, since the load generator shares its
four cores, so the speed limits are now set from what it measures.

What grew at the same time, and why:

- Web build, 5.0 MB (4.4 MB): the platform console, checkout, legal pages,
  projects and the host connections. Each loads with its own page.
- `/chat` first load, 262 KB (207 KB): the design canvas's entry, projects,
  shared threads and the connect-a-host steps in the composer.
- Server binary, 36.4 MB (30.7 MB): PayPal, projects, publishing, hosts and
  SAML.
- Server binary, 38.6 MB: the platform console's models and plans, lovecode's
  models for the terminal, and a chat's way to the cloud and back.
- Server binary, 42.1 MB on Linux: credits and packs, several accounts for each
  host and the console's usage. Smaller on a Mac (34 MB),
  so look at CI's number.
- The template new apps start from (`server/templates/`, 100 KB) is inside the
  server binary.
- Idle memory, 29 MB (12 MB), and 79 KB for an open stream (30 to 38 KB).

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
- **Server: the list of repositories is kept, and read all at once.** GitHub
  gives a hundred at a time; they were asked for one after the other, every
  time, up to 500. Now the pages after the first come together (up to 3,000
  repositories), the list is kept for a day, and an older one shows while a
  newer one is read. With 640 repositories and 400 ms an answer: 0.9 s the
  first time instead of about 3 s, then 0.03 s. The web app asks for it before
  the picker is opened and draws 40 rows at a time.
- **Server: the public price list is no longer held in memory.** Prices for a
  provider that names none came from models.dev, whose list is 7.5 MB; it was
  read whole at every start, also with no provider saved, and idle memory went
  from 31 MB to 111 MB. Now nothing is read until such a provider exists, the
  list is read as it arrives and only that provider's part is kept, and the
  memory goes back to the system.
- **Web: the blog's posts no longer load on every page.** The blog list's
  `?topic=` check and the post page's loader pulled every post's metadata into
  the main script. The topics now live in `blog/topics.ts`, and the post
  loader imports the posts lazily. Main script: 234.4 KB → 230.3 KB
  (79.2 → 77.4 KB gzip).
- **Web: everything together may be 5.56 MB, was 5.5 MB.** Added on purpose:
  the console's Usage page, the publish panel that shows every connected host,
  and several repositories for one task.
  None of it is in the main script; each loads with its own page.
- **Server: no browser.** For a day the server opened a Chrome for the agents:
  about 600 MB with a page open (measured on a Mac), on a machine with 1.6 GB.
  Now the person's own browser says what goes wrong in the preview
  (`docs/previews.md`), and Chrome is out of the kit and the image.
- Already in place and checked against the Cargo book: the release profile
  uses `lto = "fat"`, `codegen-units = 1` and `strip = "symbols"`.
  `panic = "abort"` was left out on purpose: with it, one panicking request
  would stop the whole server instead of only that request.
