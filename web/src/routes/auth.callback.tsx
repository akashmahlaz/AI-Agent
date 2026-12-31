import { createFileRoute, redirect } from '@tanstack/react-router'
import { api, landing, saveSession } from '@/lib/api'
import { firstPage } from '@/lib/next'

// The Rust OAuth callback redirects here with the session in the URL.
// Store it, then replace the URL so the token doesn't stay in history.
export const Route = createFileRoute('/auth/callback')({
  beforeLoad: async () => {
    const params = new URLSearchParams(location.hash.slice(1) || location.search)
    const token = params.get('token')
    const expiresAt = Number(params.get('expires_at') ?? '0')
    if (!token || !expiresAt) throw redirect({ to: '/login', replace: true })
    const name = params.get('name')
    saveSession({
      access_token: token,
      expires_at: expiresAt,
      user: {
        id: params.get('user_id') ?? undefined,
        email: params.get('email'),
        name,
        display_name: name,
        image: params.get('image'),
      },
    })
    // A new GitHub or Google account sets up first; everyone else goes straight in.
    const me = await api<{ onboarded?: boolean }>('/auth/me').catch(() => null)
    if (me?.onboarded === false) throw redirect({ href: firstPage(), replace: true })
    // Company sign-in from an invite comes back to the invite to join.
    const next = params.get('next')
    if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')) throw redirect({ href: next, replace: true })
    throw redirect({ href: await landing(), replace: true })
  },
})
