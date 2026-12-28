import { createFileRoute, lazyRouteComponent } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'

// /d/$token: a design shared with "Anyone with the link". No sign-in needed.
// ?screen=<id> opens that screen in full.
export const Route = createFileRoute('/d/$token')({
  validateSearch: (s: Record<string, unknown>): { screen?: string } => ({ screen: typeof s.screen === 'string' ? s.screen : undefined }),
  head: () => ({ meta: [{ title: `Shared design · ${NAME}` }, { name: 'robots', content: 'noindex' }, { name: 'referrer', content: 'no-referrer' }] }),
  component: lazyRouteComponent(() => import('@/app/design/public-page'), 'PublicDesignPage'),
})
