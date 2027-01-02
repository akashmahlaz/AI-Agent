# This app

TanStack Start (React 19 with its compiler, server rendering), TypeScript, Tailwind CSS 4.

- The start page is `src/pages/home.tsx`, a starter to replace whole, without reading it. Keep its export `Home`, and write the page itself in that file, top to bottom, with its data above: people watch it appear as you type. Split it later if it helps.
- Another page: its component in `src/pages/`, and a thin file in `src/routes/` (`about.tsx` is `/about`, `posts.$id.tsx` is `/posts/123`) like `src/routes/index.tsx`. Never edit `src/routeTree.gen.ts`.
- `src/routes/__root.tsx` holds the document and the app's title: set the real one.
- Colors, radius and fonts are variables in `src/styles.css`, for light and dark, used as `bg-background`, `text-primary`, `font-display`. Change their values with small edits.
- Load data in a route's `loader`. It also runs in the browser, so secrets and databases go in `createServerFn` from `@tanstack/react-start`. Read secrets from `process.env` there only, and name each in `.env.example`.
- Import with `#/`, which is `src/`.

Here to use, or to delete: shadcn/ui in `src/components/ui/`, `lucide-react`, TanStack Form, Table, Store, Query and DB (`src/db-collections/`), `zod`, oRPC (`src/orpc/`) or tRPC (`src/integrations/trpc/`), Drizzle on Postgres (`src/db/`, needs `DATABASE_URL`), Better Auth (`src/lib/auth.ts`), `@tanstack/ai`, tools for other agents (`src/routes/mcp.ts`). The app must run without a database or any key: show sample data until they are set.

For a TanStack or tRPC feature you aren't sure of, find its guide, made for these versions: `ls -d node_modules/@t*/*/skills/*/` and `cat` the one `SKILL.md` that fits.
