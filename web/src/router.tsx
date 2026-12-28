import { createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
import { queryClient } from './lib/query'

export function getRouter() {
  return createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: 'intent',
    // Let TanStack Query own caching; the router just triggers loads.
    defaultPreloadStaleTime: 0,
    // The router would keep "Loading…" up for half a second once shown, even
    // when the page is ready sooner.
    defaultPendingMinMs: 0,
    defaultPendingComponent: () => (
      <div className="flex h-dvh items-center justify-center text-sm text-muted-foreground">Loading…</div>
    ),
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
