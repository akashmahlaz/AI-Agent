# lovecode server

The API, the agent and its tools, sandboxes, teams and billing. It also serves
the built web app, so production is this one program and Postgres.

- Axum and Tokio; SQLx with PostgreSQL
- Argon2id for passwords, short-lived signed access tokens, AES-256-GCM for stored keys
- Tracing for logs

```sh
createdb lovecode
cp .env.example .env
cargo run                                  # http://localhost:8080
cargo run -- make-admin you@example.com    # the platform's first admin
```

## Settings

| Variable | Default | What it does |
| --- | --- | --- |
| `LOVECODE_SECRETS_KEY` | the sign-in secret | Seals every stored secret, API key and connection, so the secret that signs people in can't open them. At least 32 characters, such as from `openssl rand -base64 48`. When it is set, the server seals what is already stored again at its next start. Keep a copy somewhere safe: without it, stored secrets can't be opened. |
| `LOVECODE_SECRETS_KEY_OLD` | unset | The key before, while you change to a new one. Remove it after one start. |
| `LOVECODE_WEB_DIR` | unset | Folder with the built web app (`web/dist/client`). When set, the API also serves the SPA from the same port, so no Node server and no CORS. |
| `LOVECODE_SANDBOX` | on | Agent shell commands (`exec`, background tasks) run in a bubblewrap sandbox: only the conversation's workspace is writable, no server files or environment, and the only way out is a proxy to the public internet. Needs `/usr/bin/bwrap`; `GET /readyz` reports `"sandbox": true` when it works. `off` turns it off. |
| `LOVECODE_AGENT_NET` | on | Linux: agents' commands and previews reach the public internet through a proxy; private addresses and this server stay closed. A team's network rule narrows it. `off` leaves them no way out. |
| `LOVECODE_SANDBOX_NET` | off | macOS only: `on` lets sandboxed commands reach the internet and open ports of their own, so agents can install packages. This server's port and its database stay closed to them. |
| `LOVECODE_PREVIEW_DOMAIN` | `localhost` when `LOVECODE_WEB_ORIGIN` is local, else no previews | The domain running apps are shown on, each at `p-<token>.<domain>`. Needs a wildcard DNS record and certificate that lead to this server. Use a different domain from the site's: these apps run code people and agents wrote. |
| `LOVECODE_SITES_DOMAIN` | `localhost` when `LOVECODE_WEB_ORIGIN` is local, else no hosting | The domain published sites live on, each at `<address>.<domain>`. Needs a wildcard DNS record and certificate that lead to this server, and must not be the app's own domain or a parent of it. |
| `LOVECODE_SITES_IP` | unset | This server's public IPv4 address, for people's own domains without a subdomain (`chai.com` can't have a CNAME record). |
| `VERCEL_INTEGRATION_SLUG`, `VERCEL_CLIENT_ID`, `VERCEL_CLIENT_SECRET` | unset | A Vercel integration, so people connect Vercel with one press instead of a token. Its redirect URL is `<LOVECODE_OAUTH_REDIRECT_BASE>/auth/oauth/vercel/callback`; it needs read and write on deployments, projects, all project environment variables and domains, and read on team and user. Its short-lived tokens are requested as needed and kept only in memory. |
| `NETLIFY_CLIENT_ID`, `NETLIFY_CLIENT_SECRET` | unset | A Netlify OAuth app, so people connect Netlify with one press instead of pasting a token. Its redirect URL is `<LOVECODE_OAUTH_REDIRECT_BASE>/auth/oauth/netlify/callback`. |
| `LOVECODE_AWS_TEMPLATE_URL` | unset | The public S3 address of `aws/lovecode-deploy.yaml`. With `LOVECODE_AWS_ACCOUNT_ID` and the server's own AWS credentials, people connect AWS by making a role instead of pasting a key. |
| `LOVECODE_BROWSER_MAX` | 4 | Browsers agents look at pages with, open at once. Each takes about 300 MB; an unused one closes after 3 minutes. |
| `CHROME_BIN` | found by itself | The Chrome they use: the kit's, else the computer's. |
| `LOVECODE_PREVIEW_MAX` | 20 | Apps shown at once on this server. One person has at most 3; an unused one stops after 30 minutes. |
| `LOVECODE_HOST_EXEC` | off | `1` runs shell commands directly on the host when there is no sandbox. Keep it off on any shared server. Child processes always start with an empty environment. |
| `LOVECODE_GIT_REMOTE_BASE` | `https://github.com` | Where coding chats clone from and push to. Only for tests with a local remote. |
| `LOVECODE_GITHUB_API` | `https://api.github.com` | A stand-in for GitHub's API (and for github.com at `<it>/web`). Only for tests; release builds ignore it. |
| `LOVECODE_MIGRATE` | off | `1` applies `migrations/` at startup. Off by default so a database set up by hand isn't touched. |
| `LOVECODE_<PROVIDER>_BASE_URL` | built-in | Overrides a provider's API base URL, for example `LOVECODE_DEEPSEEK_BASE_URL`. Useful for a gateway or a local mock model. |
| `RESEND_API_KEY` | unset | Sends email through Resend. Without it (or without `EMAIL_FROM`) every email is only written to the log and `sent_emails`. |
| `EMAIL_FROM` | unset | The sender, on a domain verified in Resend, e.g. `lovecode <hello@mail.example.com>`. |
| `RESEND_WEBHOOK_SECRET` | unset | The `whsec_…` signing secret of the Resend webhook pointed at `POST /webhooks/resend` (bounces and complaints). Without it that endpoint answers 404. |

Security rules the agent now follows: file tools stay inside the run's
workspace (`LOVECODE_WORKSPACE_ROOT/<user>/<run>`), there are no server-wide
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

## Coding chats on a repository

Start a run with `"repo": "owner/name"` (and optionally `"branch"`). The
server clones it into the conversation's workspace with the user's GitHub
token; later runs in the conversation reuse that checkout. The agent edits
and tests it in the sandbox, then calls `publish_changes`:
the commit and a git bundle are made inside the sandbox, and the server
pushes the bundle from a fresh bare repository of its own and opens the pull
request. The server never runs git in the agent's workspace (a planted hook
or config there would run on the host), and the token never enters the
sandbox or a file. Needs `git` and `bwrap` on the host.

The chat's files are served for the editor at
`GET /agent/conversations/{id}/files`, `GET|PUT .../files/content?path=`
and `GET .../changes` (the diff since the clone, run inside the sandbox).
Every path is resolved inside the workspace; `..`, absolute paths and
symlinks that lead outside it are refused, for the agent's tools too.

## Connecting GitHub (GitHub App)

Users connect GitHub by installing your GitHub App on the repositories they
choose; nobody pastes a token. Set all five, or the Connect GitHub button
says the app isn't set up:

- `LOVECODE_GITHUB_APP_ID`, `LOVECODE_GITHUB_APP_SLUG` (the name in its URL; only used when GitHub can't be asked for it)
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (from the app's page)
- `LOVECODE_GITHUB_APP_PRIVATE_KEY`: the app's private key, as PEM or the
  whole PEM base64-encoded

The app's callback URL is `<LOVECODE_OAUTH_REDIRECT_BASE>/auth/oauth/github/callback`
with "Request user authorization (OAuth) during installation" on. The
server checks with GitHub which installations the user can reach (the
`installation_id` in a URL can be forged), then works with installation
tokens it mints for an hour at a time. Repository permissions needed:
Contents, Pull requests and Administration, read and write; Workflows, write;
Actions, read and write.

Administration is what makes new repositories in a person's own account
("Put on GitHub"). Without it they make the empty repository on GitHub's page
themselves, and the code is pushed once it exists. Workflows is needed to push
code that has `.github/workflows`. After adding a permission, each person
accepts it on GitHub and connects once more.

A user's own provider endpoint (Settings > Providers, Base URL) must be
https on a public address; runs call it through a client that only
connects to public addresses.

## Instructions, memory and compacting

`GET|PUT /persona` holds each user's standing instructions (up to 8,000
characters), added to every run's system prompt. `GET /memory` and
`DELETE /memory/{id}` list and forget what the agent saved with
`memory_store`. `POST /agent/conversations/{id}/compact?mode=llm` replaces
all but the last 8 messages with a summary the agent sees as context; it
is refused while a run is live.

## People's own domains

Sites on this server's hosting can have domains of their own, and each needs a
certificate. Put a proxy in front that makes them when first asked for, and let
it ask this server whether a name is really one of its sites. With Caddy:

```
{
  on_demand_tls {
    ask http://127.0.0.1:8080/sites/tls
  }
}
https:// {
  tls {
    on_demand
  }
  reverse_proxy 127.0.0.1:8080
}
```

A domain goes live once its records are seen: one that leads here, and a TXT
record that proves whose it is.
