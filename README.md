<div align="center">

# lovecode

**One sentence in. A reviewed pull request out.**

A coding agent for your browser and your terminal. Rust all the way through the server and the CLI, a tiny web app on top, and nothing hidden: you see every thought, every file and every command as it happens.

[Open the app](https://lovecode.in) · [Get it for your terminal](#in-your-terminal) · [Run it yourself](#run-it-yourself) · [Contribute](CONTRIBUTING.md)

[![Web](https://github.com/akashmahlaz/LoveCode/actions/workflows/web.yml/badge.svg)](https://github.com/akashmahlaz/LoveCode/actions/workflows/web.yml)
[![love](https://github.com/akashmahlaz/LoveCode/actions/workflows/love.yml/badge.svg)](https://github.com/akashmahlaz/LoveCode/actions/workflows/love.yml)
[![Budgets](https://github.com/akashmahlaz/LoveCode/actions/workflows/budgets.yml/badge.svg)](https://github.com/akashmahlaz/LoveCode/actions/workflows/budgets.yml)

<img src="docs/images/task.webp" alt="A task in lovecode: the agent's thoughts, the files it wrote and the result" width="900">

</div>

## What we believe

- **Results first.** An agent is as good as the work it hands back. It reads before it writes, runs the tests, tries to break its own change, and reads the diff once more before it says "done".
- **It finishes.** A task doesn't stop halfway because a step went wrong or a page was closed. Work goes on in the cloud, and a restart picks it up where it was.
- **Nothing is hidden.** One agent, one trace. No theatre of five bots talking to each other: thoughts, reads, edits and command output, in order, live.
- **Any model.** Bring a key from the provider you like, run a model on your own computer, or use the ones your plan includes. Never locked in.
- **Fast is a feature.** Speed has a budget here, and a change that goes over it fails the build.

## See it

<table>
<tr>
<td width="50%"><img src="docs/images/design.webp" alt="Three app screens on the design canvas"><br><b>Design on a canvas.</b> Say what the app is for and get real screens side by side. Click any text to change it, comment, compare versions, then press Build.</td>
<td width="50%"><img src="docs/images/review.webp" alt="The review page of a finished task"><br><b>Review like a person.</b> What was done, what was tried to break it, and the notes worth your eyes, before one press opens the pull request.</td>
</tr>
<tr>
<td><img src="docs/images/cli-done.webp" alt="love fixing a bug in the terminal"><br><b>In your terminal.</b> <code>love</code> is one small Rust program with the same agent inside. <code>/undo</code>, <code>/diff</code> and <code>/commit</code> are one word away.</td>
<td><img src="docs/images/cli-start.webp" alt="Choosing a model in love"><br><b>Your model, your choice.</b> A lovecode account, a key of your own, or Ollama and LM Studio on your computer.</td>
</tr>
<tr>
<td><img src="docs/images/policies.webp" alt="Workspace policies written as sentences"><br><b>Made for teams.</b> Policies read as sentences. Roles, groups, budgets, approvals, audit log, SAML and OpenID Connect sign-in, SCIM.</td>
<td><img src="docs/images/console-models.webp" alt="The console where the platform's admin adds models"><br><b>Run the whole platform.</b> The Console holds people, plans, coupons, payments, model providers and what each plan may use.</td>
</tr>
<tr>
<td><img src="docs/images/members.webp" alt="Members of a workspace"><br><b>People and seats,</b> with what each may open and what it costs.</td>
<td><img src="docs/images/dark.webp" alt="A new task in dark mode"><br><b>And it is calm,</b> by day and by night.</td>
</tr>
</table>

<sub>The team, the tasks and the numbers in these pictures are made up.</sub>

## How fast

Every push is measured by [`budgets.yml`](.github/workflows/budgets.yml) against [`budgets.json`](budgets.json). These are from GitHub's shared 4-core machine, with the load generator on the same machine, on 30 December 2026:

| | Measured |
| --- | --- |
| Server's memory when idle | 29 MB |
| Memory per person watching a live workspace | 8.5 KB |
| One event reaching 2,000 live viewers | 34 ms |
| Signed-in requests (`/auth/me`), 64 at a time | 4,859 a second |
| Home page, first paint on simulated Fast 4G | 0.4 s |
| Home page, everything it loads | 149 KB |
| `love`, the whole program (Apple silicon) | 3.1 MB |

How: one Rust server that also serves the site, so there is no Node in production. The web app is a static shell with a small React runtime ([TanStack Redact](https://tanstack.com)), and each page loads its own code only. Live work arrives over one connection instead of polling. More in [docs/performance.md](docs/performance.md).

## In your terminal

macOS, Linux, and Windows inside WSL:

```sh
curl -fsSL https://lovecode.in/install.sh | sh
love
```

It opens in the folder you are in. In your home folder it asks which project you mean. It keeps itself up to date. Everything it can do is in [cli/README.md](cli/README.md).

## Run it yourself

With Docker, the app and its database in one go: [deploy/README.md](deploy/README.md).

To work on it, you need Rust, Node 22 and PostgreSQL:

```sh
git clone https://github.com/akashmahlaz/LoveCode && cd LoveCode
createdb lovecode
cp server/.env.example server/.env     # set DATABASE_URL
(cd server && cargo run)               # http://localhost:8080
(cd web && npm install && cp .env.example .env && npm run dev)   # http://localhost:3000
```

Sign up, confirm your email (without an email key the code is in the server's log), and make yourself the admin:

```sh
cd server && cargo run -- make-admin you@example.com
```

## What is where

```
server/    the API, the agent and its tools, sandboxes, billing   Rust · Axum · SQLx · Postgres
web/       the site and the app                                  TanStack Start · Router · Query
cli/       love, the terminal agent: the server's own agent code  Rust
deploy/    run it on your own machine                             Docker
docs/      performance, and what each page does today
scripts/   speed and size checks
```

The agent is written once. `cli/` includes the server's agent files, so a better edit tool or a smarter retry reaches the browser and the terminal in the same commit.

## Safe by default

- Commands run in a sandbox: only the task's folder is writable, and the way out leads to the public internet only, never to the server's own network.
- Keys are sealed with AES-256-GCM and never shown to a model. Secrets are cut out of what the agent reads.
- Nothing reaches your repository until you push it or open a pull request.

Found a hole? Please open an issue that says only that you found one, without the details, and we'll arrange a private way to share them.

## Where it stands

Working today: the web app, the terminal agent, teams and the admin console. Not out yet: a Mac app, a Windows app, phone apps, and runners inside a company's own network.

If lovecode's way of working speaks to you, a star helps others find it, and [CONTRIBUTING.md](CONTRIBUTING.md) has good places to start.
