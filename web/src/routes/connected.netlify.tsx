import { createFileRoute, redirect } from '@tanstack/react-router'
import { finishNetlify } from '@/app/hosts/data'
import { NotConnected } from '@/app/hosts/not-connected'

// Netlify's answer lands here through the server; it is finished signed in,
// then the person is back on the page they started from.
export const Route = createFileRoute('/connected/netlify')({
  beforeLoad: async () => {
    const q = new URLSearchParams(location.hash.slice(1))
    let back: string
    try {
      back = (await finishNetlify(q.get('code') ?? '', q.get('state') ?? '')).back
    } catch (e) {
      return { why: e instanceof Error ? e.message : 'Netlify could not be connected.' }
    }
    throw redirect({ href: back, replace: true })
  },
  component: () => <NotConnected name="Netlify" why={Route.useRouteContext().why} />,
})
