# This app

TanStack Start (React, server rendering), TypeScript, Tailwind CSS 4, Vite and Nitro.

- `npm run dev` starts it. `npm run check` builds it and checks the types.
- A page is a file in `src/routes/`: `about.tsx` is `/about`, `posts.$id.tsx` is `/posts/123`. `src/routeTree.gen.ts` is written by the dev server and the build: never edit it.
- `src/routes/__root.tsx` holds the document, the title and what every page shares. A page sets its own title and description with `head`.
- Load data in a route's `loader`. It also runs in the browser, so secrets and databases go in `createServerFn` from `@tanstack/react-start`. An API for others is a route with `server.handlers`.
- Read secrets from `process.env` inside server functions only, and name each one in `.env.example`.
- Colors and fonts are in `@theme` in `src/styles.css`, as `bg-page`, `text-ink`, `font-display`. Use those names, not raw values.
- Components go in `src/components/`. Import with `@/`.
- The docs answer in plain text: https://tanstack.com/start/latest/docs/framework/react/overview.md
