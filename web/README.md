# Operon web (TanStack Start, SPA mode)

The browser app for Operon: sign in, chat with the coding agent (live
streaming of text, reasoning and tool calls), and settings for model keys
and GitHub. It replaces the Next.js app in the repo root.

- TanStack Start in SPA mode (`spa.enabled`): the build prerenders one shell
  (`dist/client/_shell.html`) and everything else runs in the browser.
- TanStack Router (file routes in `src/routes`), Query v5 for server data,
  DB for the chat list (live queries, instant renames and deletes that roll
  back if the server says no), Form for every form.
- shadcn/ui components (`src/components/ui`), same colour tokens as the old app.

## Run

```bash
npm install
cp .env.example .env   # VITE_API_URL=http://127.0.0.1:8080 for a separate API
npm run dev            # http://localhost:3000
npm run build          # dist/client, plus .br/.gz copies of every asset
```

In production, leave `VITE_API_URL` empty and set `OPERON_WEB_DIR` on the
Rust server to `dist/client`: one binary serves the API and the app.
`Dockerfile.app` in the repo root builds exactly that image.

## Keeping it small

- Anything a route `loader` imports ends up in the main bundle. Loaders use
  `src/lib/queries.ts` (plain Query options); TanStack DB lives in
  `src/lib/data.ts` and only loads with the signed-in app.
- Markdown (marked + DOMPurify) loads on first use in its own chunk.
- Streamed tokens are applied once per network chunk, not once per token.
