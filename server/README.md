# Operonx [temprary name ]

Rust backend for our software , name of software not choosen still. The Next.js app remains the frontend while backend responsibilities move here.

## Stack

- Axum + Tokio for HTTP and async runtime
- Tower HTTP for tracing and CORS middleware
- SQLx + PostgreSQL for persistence and migrations
- Argon2id PHC password hashes for credentials
- HMAC-SHA256 signed access tokens in HTTP-only cookies
- UUID v7 identifiers for sortable primary keys
- Tracing + env filters for structured runtime diagnostics

## Local Setup

Start the local PostgreSQL database from the repository root:

```powershell
docker compose up -d postgres
```

The development database URL is:

```text
postgres://postgres:operon_dev@localhost:5432/operon
```

For Windows Rust builds, install either Visual Studio Build Tools with the Visual C++ workload or a GNU toolchain that provides `gcc.exe` and `dlltool.exe`.

Copy `.env.example` to `.env` and update secrets locally.

```powershell
cargo check
cargo run
```

The API listens on `127.0.0.1:8080` by default. In development, if that port is already occupied, `cargo run` automatically tries nearby ports such as `8081` and logs the bound address. The Next.js `/api/coding/*` proxy tries `8080` then `8081` unless `OPERON_API_URL` is set.

## Settings added in the Dec 2026 rebuild

| Variable | Default | What it does |
| --- | --- | --- |
| `OPERON_WEB_DIR` | unset | Folder with the built web app (`web/dist/client`). When set, the API also serves the SPA from the same port, so no Node server and no CORS. |
| `OPERON_HOST_EXEC` | off | `1` turns on `exec` and background tasks. They run on the API host itself, so keep this off on any shared server until runs move to per-user sandboxes. Child processes always start with an empty environment. |
| `OPERON_MIGRATE` | off | `1` applies `migrations/` at startup. Off by default so a database set up by hand isn't touched. |
| `OPERON_<PROVIDER>_BASE_URL` | built-in | Overrides a provider's API base URL, for example `OPERON_DEEPSEEK_BASE_URL`. Useful for a gateway or a local mock model. |

Security rules the agent now follows: file tools stay inside the run's
workspace (`OPERON_WORKSPACE_ROOT/<user>/<run>`), there are no server-wide
file, shell or environment tools, and model-chosen URLs (`web_fetch`,
`http_request`, `web_scrape`, attachments) can't reach private, loopback or
cloud-metadata addresses.

## Initial Routes

- `GET /healthz`
- `GET /readyz`
- `POST /auth/signup`
- `POST /auth/login`
- `POST /auth/logout`
- `GET /auth/me`

## Migration Direction

The first migration creates the durable core for the app: users, auth sessions, OAuth accounts, provider profiles, conversations, messages, runs, run events, memories, and audit logs. The durable `runs` and `run_events` tables are the base for Copilot-like long-running agent continuity.
