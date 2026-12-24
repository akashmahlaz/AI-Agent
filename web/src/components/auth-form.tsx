import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { InkFace } from '@/components/ink-face'
import { api, githubSignInUrl, googleOAuthUrl, login, signup } from '@/lib/api'

type Mode = 'login' | 'signup'
type Field = 'name' | 'email' | 'password'

const GITHUB_NOTES: Record<string, string> = {
  exists: 'That email already has an account here. Log in with your password, then connect GitHub from the chat.',
  error: "GitHub sign-in didn't finish. Please try again.",
}

function check(mode: Mode, field: Field, value: string): string | undefined {
  const v = field === 'password' ? value : value.trim()
  if (field === 'name') return v ? undefined : 'Tell us your name'
  if (field === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? undefined : 'Enter a valid email address'
  if (mode === 'signup') return v.length >= 12 ? undefined : 'Use at least 12 characters'
  return v ? undefined : 'Enter your password'
}

export function AuthForm({ mode, next, github }: { mode: Mode; next?: string; github?: string }) {
  const navigate = useNavigate()
  const isSignup = mode === 'signup'
  const fields: Field[] = isSignup ? ['name', 'email', 'password'] : ['email', 'password']
  const [values, setValues] = useState({ name: '', email: '', password: '' })
  const [shown, setShown] = useState<Partial<Record<Field, string>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(github ? (GITHUB_NOTES[github] ?? null) : null)
  const { data: methods } = useQuery({
    queryKey: ['auth-methods'],
    queryFn: () => api<{ google: boolean; github: boolean }>('/auth/methods'),
    staleTime: Infinity,
  })

  const firstName = values.name.trim().split(/\s+/)[0]

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errors = Object.fromEntries(fields.map((f) => [f, check(mode, f, values[f])]))
    setShown(errors)
    if (Object.values(errors).some(Boolean)) return
    setBusy(true)
    setError(null)
    try {
      if (isSignup) await signup(values.name.trim(), values.email.trim(), values.password)
      else await login(values.email.trim(), values.password)
      await navigate({ to: next && next.startsWith('/') && !next.startsWith('//') ? next : '/chat', replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
      setBusy(false)
    }
  }

  return (
    <div className="paper flex min-h-dvh flex-col">
      <header className="px-5 py-5 md:px-8">
        <Link to="/" className="font-display rounded-lg text-[26px] leading-none">
          Operon
        </Link>
      </header>
      <main className="flex flex-1 justify-center px-5 pb-16 pt-6 md:pt-14">
        <div className="auth w-full max-w-[400px]" data-mode={mode}>
          <InkFace size={44} />
          <h1 className="font-display mt-5 text-[32px] leading-[1.05] tracking-[-0.01em] md:text-[40px]">
            {isSignup ? 'Hello. Who is this for?' : 'Welcome back.'}
          </h1>
          <p className="mt-2 text-[15px] text-muted-foreground" aria-live="polite">
            {isSignup
              ? firstName
                ? `Hi ${firstName}. Your agent will sign its pull requests for you.`
                : 'Your agent will sign every pull request with your name.'
              : 'Pick up where you left off.'}
          </p>

          {(methods?.github || methods?.google) && (
            <div className="mt-8 grid gap-2.5">
              {methods.github && (
                <Button variant="outline" className="press h-11 rounded-xl bg-card text-[15px]" asChild>
                  <a href={githubSignInUrl()}>
                    <GitHubMark />
                    Continue with GitHub
                  </a>
                </Button>
              )}
              {methods.google && (
                <Button variant="outline" className="press h-11 rounded-xl bg-card text-[15px]" asChild>
                  <a href={googleOAuthUrl()}>Continue with Google</a>
                </Button>
              )}
              <div className="my-3 flex items-center gap-3 text-[13px] text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                or with email
                <span className="h-px flex-1 bg-border" />
              </div>
            </div>
          )}

          <form noValidate onSubmit={submit} className={methods?.github || methods?.google ? 'grid gap-4' : 'mt-8 grid gap-4'}>
            {fields.map((f) => (
              <div key={f} className="grid gap-1.5">
                <Label htmlFor={f} className="text-sm font-medium">
                  {f === 'name' ? 'Your name' : f === 'email' ? 'Email' : 'Password'}
                </Label>
                <Input
                  id={f}
                  name={f}
                  type={f === 'password' ? 'password' : f === 'email' ? 'email' : 'text'}
                  autoComplete={f === 'name' ? 'name' : f === 'email' ? 'email' : isSignup ? 'new-password' : 'current-password'}
                  // A blank placeholder lets the face notice typing in CSS.
                  placeholder=" "
                  value={values[f]}
                  aria-invalid={shown[f] ? true : undefined}
                  aria-describedby={shown[f] ? `${f}-error` : undefined}
                  onChange={(e) => {
                    const value = e.target.value
                    setValues((v) => ({ ...v, [f]: value }))
                    if (shown[f]) setShown((s) => ({ ...s, [f]: check(mode, f, value) }))
                  }}
                  onBlur={() => values[f] && setShown((s) => ({ ...s, [f]: check(mode, f, values[f]) }))}
                  className="h-11 rounded-xl bg-card px-3.5 text-base md:text-[15px]"
                />
                {shown[f] && (
                  <p id={`${f}-error`} className="text-[13px] text-destructive">
                    {shown[f]}
                  </p>
                )}
              </div>
            ))}
            {error && (
              <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-[14px] text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={busy} className="press mt-1 h-11 rounded-xl text-[15px]">
              {busy ? 'One moment…' : isSignup ? 'Create my account' : 'Log in'}
            </Button>
          </form>

          <p className="mt-6 text-sm text-muted-foreground">
            {isSignup ? 'Already have an account? ' : 'New here? '}
            <Link to={isSignup ? '/login' : '/signup'} className="font-medium text-neel underline-offset-4 hover:underline">
              {isSignup ? 'Log in' : 'Create an account'}
            </Link>
          </p>
        </div>
      </main>
    </div>
  )
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}
