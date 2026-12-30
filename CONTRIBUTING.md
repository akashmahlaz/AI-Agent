# Contributing

Thank you for looking under the hood. Small, finished changes are the best kind.

## Start

Set it up as in the [README](README.md#run-it-yourself), then:

| Working on | Check it with |
| --- | --- |
| `server/` | `createdb lovecode_test`, then `TEST_DATABASE_URL=postgres://localhost/lovecode_test cargo test --bins`. Database tests are skipped without that address. |
| `web/` | `npm run typecheck` and `npm run build` |
| `cli/` | `cargo test` |
| Speed or size | `scripts/perf/run-all.sh`, see [docs/performance.md](docs/performance.md) |

A change to the agent in `server/src/agent/` is a change to `love` too: run both test suites.

## Good places to start

- A model provider that `love` doesn't know yet: `cli/src/providers.rs` is one table.
- A language the diff view doesn't colour: `web/src/components/markdown-render.tsx`.
- Anything in [docs/parity](docs/parity/README.md) marked `missing` or `differs`: it lists, page by page, what is real today.

## What we look for

- It does one thing, and you tried it, not only the tests.
- Words people read are short and plain. An error says what to do next.
- A new dependency earns its size. If a budget has to grow, say why in the same change.
- Migrations are only ever added, never edited: they are checksummed.
- No secret in a commit, a log or an error message.

Open an issue before a large change, so nobody writes something twice.
