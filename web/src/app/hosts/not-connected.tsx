import { Link } from '@tanstack/react-router'

/** Where a connection that failed ends: what went wrong, and where to try again. */
export function NotConnected({ name, why }: { name: string; why: string }) {
  return (
    <main style={{ maxWidth: 420, margin: '20vh auto', padding: 20, display: 'grid', gap: 12 }}>
      <h1 style={{ fontSize: 22, fontWeight: 500 }}>{name} isn’t connected</h1>
      <p>{why}</p>
      <Link to="/integrations" search={{ open: 'hosting' }} style={{ textDecoration: 'underline' }}>
        Open Integrations
      </Link>
    </main>
  )
}

/** They wanted one more account and came back with one they have. */
export function AlreadyConnected({ name, accounts, back, more }: { name: string; accounts: string[]; back: string; more: string }) {
  return (
    <main style={{ maxWidth: 440, margin: '20vh auto', padding: 20, display: 'grid', gap: 14 }}>
      <h1 style={{ fontSize: 22, fontWeight: 500 }}>{accounts.length === 1 ? `@${accounts[0]} is connected already` : 'These are connected already'}</h1>
      {accounts.length > 1 && <p>{accounts.map((a) => `@${a}`).join(', ')}</p>}
      <p>
        To add an organization, choose it on {name}’s page. For a different person’s account, sign in to that one on {name} first.
      </p>
      <p style={{ display: 'flex', gap: 18 }}>
        <a href={more} style={{ textDecoration: 'underline' }}>
          Choose another account
        </a>
        <a href={back} style={{ textDecoration: 'underline' }}>
          Go back
        </a>
      </p>
    </main>
  )
}
