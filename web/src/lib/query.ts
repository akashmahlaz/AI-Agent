import { QueryClient } from '@tanstack/react-query'

// One QueryClient for the whole SPA. There is no server rendering of data,
// so a module-level client is safe and lets TanStack DB collections share it.
// Kept in its own module so the router (and the login page) don't pull in
// TanStack DB; that loads with the signed-in app.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
  },
})
