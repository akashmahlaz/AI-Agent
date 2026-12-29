import { Link } from '@tanstack/react-router'

/** Where a connection that failed ends: what went wrong, and where to try again. */
export function NotConnected({ name, why }: { name: string; why: string }) {
  return (
    <main style={{ maxWidth: 420, margin: '20vh auto', padding: 20, display: 'grid', gap: 12 }}>
      <h1 style={{ fontSize: 22, fontWeight: 500 }}>{name} isn’t connected</h1>
      <p>{why}</p>
      <Link to="/integrations" search={{ open: 'hosting' }} style={{ textDecoration: 'underline' }}>
        Open Hosting in Settings
      </Link>
    </main>
  )
}
