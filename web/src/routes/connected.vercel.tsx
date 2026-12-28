import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { finishVercel } from '@/app/hosts/data'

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
  component: NotConnected,
})

function NotConnected() {
  const { why } = Route.useRouteContext()
  return (
    <main style={{ maxWidth: 420, margin: '20vh auto', padding: 20, display: 'grid', gap: 12 }}>
      <h1 style={{ fontSize: 22, fontWeight: 500 }}>Vercel isn’t connected</h1>
      <p>{why}</p>
      <Link to="/integrations" style={{ textDecoration: 'underline' }}>
        Go to Integrations
      </Link>
    </main>
  )
}
