import { createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
import { queryClient } from './lib/query'
import { Boot } from './components/boot'

export function getRouter() {
  return createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: 'intent',
    // Let TanStack Query own caching; the router just triggers loads.
    defaultPreloadStaleTime: 0,
    // The router would keep the skeleton up for half a second once shown, even
    // when the page is ready sooner.
    defaultPendingMinMs: 0,
    // A click that takes longer than this shows the next page's shape.
    defaultPendingMs: 200,
    defaultPendingComponent: Boot,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
