# lovecode: notes for coding agents

- `server/` Rust (Axum, SQLx, Postgres). `web/` TanStack Start in SPA mode, built to static files the server serves. `cli/` is `love`, the terminal agent.
- `cli/` includes files of `server/src/agent/` by path (`cli/src/agent/mod.rs`). After changing the agent, check and test both.
- Never edit a file in `server/migrations/`; add one with a later timestamp.
- Tests: `cd server && TEST_DATABASE_URL=… cargo test --bins`; `cd cli && cargo test`; `cd web && npm run typecheck && npm run build`.
- The web app uses a small React runtime (TanStack Redact, `web/vite.config.ts`): Activity and fragment refs are off. What a route's `loader` imports lands in the main bundle, so loaders use only `src/lib/queries.ts`.
- Sizes and speeds have limits in `budgets.json`; raise one only on purpose, with the reason in `docs/performance.md`.
- Platform admins are `users.role = 'admin'` in the database, never a list in the environment.
- A push to `main` that passes its checks goes live. Never commit secrets; `handover.md` and `.env*` stay out.
