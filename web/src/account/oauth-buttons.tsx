import { useState, type MouseEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, githubSignInUrl, googleOAuthUrl } from '@/lib/api'
import { GitHubIcon, GoogleIcon } from './icons'

export interface AuthMethods {
  google: boolean
  github: boolean
}

/** Which sign-in buttons this server can honour (GET /auth/methods). */
export function useAuthMethods() {
  const { data } = useQuery({
    queryKey: ['auth-methods'],
    queryFn: () => api<AuthMethods>('/auth/methods'),
    staleTime: Infinity,
  })
  return data
}

/**
 * "Continue with GitHub" and "Continue with Google", each shown only when
 * the server has it set up, then the "or with email" line. The buttons are
 * real links to the server's sign-in; pressing one says it is opening.
 */
export function OAuthButtons({ methods, onOpen }: { methods: AuthMethods; onOpen?: () => void }) {
  const [opening, setOpening] = useState<'GitHub' | 'Google' | null>(null)
  // Once one is opening, a second press (on either) does nothing.
  const open = (which: 'GitHub' | 'Google') => (e: MouseEvent) => {
    if (opening) return e.preventDefault()
    setOpening(which)
    onOpen?.()
  }
  return (
    <>
      <div className="oauth">
        {methods.github && (
          <a className="btn" href={githubSignInUrl()} onClick={open('GitHub')} aria-disabled={opening ? true : undefined}>
            <GitHubIcon />
            <span>{opening === 'GitHub' ? 'Opening GitHub…' : 'Continue with GitHub'}</span>
          </a>
        )}
        {methods.google && (
          <a className="btn ghost" href={googleOAuthUrl()} onClick={open('Google')} aria-disabled={opening ? true : undefined}>
            <GoogleIcon />
            <span>{opening === 'Google' ? 'Opening Google…' : 'Continue with Google'}</span>
          </a>
        )}
      </div>
      <div className="or">or with email</div>
    </>
  )
}
