import { QueryClient } from '@tanstack/react-query'

// One QueryClient for the whole SPA. There is no server rendering of data,
// so a module-level client is safe. TanStack DB was measured twice and left out:
// see web/README.md.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
  },
})
