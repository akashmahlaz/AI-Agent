import { createFileRoute, redirect } from '@tanstack/react-router'
import { finishVercel } from '@/app/hosts/data'
import { NotConnected } from '@/app/hosts/not-connected'

// Vercel's answer lands here through the server; it is finished signed in,
// then the person is back on the page they started from.
export const Route = createFileRoute('/connected/vercel')({
  beforeLoad: async () => {
    const q = new URLSearchParams(location.hash.slice(1))
    let back: string
    try {
      back = (await finishVercel(q.get('code') ?? '', q.get('state') ?? '')).back
    } catch (e) {
      return { why: e instanceof Error ? e.message : 'Vercel could not be connected.' }
    }
    throw redirect({ href: back, replace: true })
  },
  component: () => <NotConnected name="Vercel" why={Route.useRouteContext().why} />,
})
