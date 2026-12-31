# This app

TanStack Start (React 19 with its compiler, server rendering), TypeScript, Tailwind CSS 4, Vite and Nitro.

- `npm run dev` starts it. `npm run check` lints it, builds it and checks the types.
- A page is a file in `src/routes/`: `about.tsx` is `/about`, `posts.$id.tsx` is `/posts/123`. `src/routeTree.gen.ts` is written by the dev server and the build: never edit it.
- `src/routes/__root.tsx` holds the document, the title and what every page shares. A page sets its own title and description with `head`. Set the app's real title there first.
- Load data in a route's `loader`. It also runs in the browser, so secrets and databases go in `createServerFn` from `@tanstack/react-start`. An API for others is a route with `server.handlers`.
- Read secrets from `process.env` inside server functions only, and name each one in `.env.example`.
- Colors, radius and fonts are variables in `src/styles.css`, for light and dark, used as `bg-background`, `text-primary`, `font-display`. Give them this project's values, then use the names, not raw colors.
- Import with `#/`, which is `src/`.

What is here, to use when the app needs it and to delete when it doesn't:

- `src/components/ui/`: shadcn/ui (Radix). Icons from `lucide-react`.
- Forms `@tanstack/react-form`, tables `@tanstack/react-table`, shared state `@tanstack/react-store`, server data `@tanstack/react-query`, checks `zod`.
- `src/db-collections/`: data the browser holds and queries live (TanStack DB).
- `src/orpc/`: typed procedures, also as plain HTTP with a reference page at `/api`. `src/integrations/trpc/`: the same with tRPC. Keep one of the two.
- `src/db/`: Drizzle on Postgres, opened at the first query: `db()`. Tables in `schema.ts`; `npm run db:generate`, then `db:migrate`. It needs `DATABASE_URL`.
- `src/lib/auth.ts` and `auth-client.ts`: sign-in with Better Auth, at `/api/auth`. It needs the database and `BETTER_AUTH_SECRET`.
- `src/routes/mcp.ts`: tools for other agents. `@tanstack/ai`: chat and streaming with a model.

The app runs without a database or any key. Until they are set, show pages with sample data and say so in the code, rather than a page that fails.

The docs answer in plain text: https://tanstack.com/start/latest/docs/framework/react/overview.md. This template: https://github.com/akashmahlaz/LoveCode/tree/main/server/templates/tanstack-start
