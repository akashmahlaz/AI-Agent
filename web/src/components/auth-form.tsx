import { NAME } from '@/lib/brand'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { GitHubMark, Logo } from '@/components/logo'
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

  const social = methods?.github || methods?.google
  return (
    <div className="wash flex min-h-dvh flex-col">
      <header className="flex h-[68px] items-center justify-between px-[18px] text-[14.5px] sm:px-8">
        <Link to="/" className="flex items-center gap-[9px] rounded-lg text-[18px] font-semibold tracking-[-0.02em]" aria-label={`${NAME} home`}>
          <Logo size={22} />
          {NAME}
        </Link>
        <p className="text-muted-foreground">
          <span className="max-sm:hidden">{isSignup ? 'Already have an account? ' : `New to ${NAME}? `}</span>
          <Link to={isSignup ? '/login' : '/signup'} className="font-medium text-foreground underline-offset-[3px] hover:underline">
            {isSignup ? 'Log in' : 'Create an account'}
          </Link>
        </p>
      </header>
      <main className="grid flex-1 place-items-center px-5 pb-24 pt-6 sm:pb-36">
        <div className="auth-shadow w-full max-w-[400px] rounded-[20px] border bg-card px-[22px] pb-6 pt-7 sm:rounded-3xl sm:px-8 sm:pb-8 sm:pt-9">
          <h1 className="text-[34px] font-medium leading-[1.1] tracking-[-0.04em]">
            {isSignup ? 'Create your account' : `Log in to ${NAME}`}
          </h1>
          <p className="mt-2 text-[15.5px] text-muted-foreground">
            {isSignup ? 'Your first task takes a minute to start.' : 'Pick up where your tasks left off.'}
          </p>

          {social && (
            <>
              <div className="mt-7 grid gap-2.5">
                {methods.github && (
                  <a
                    href={githubSignInUrl()}
                    className="pill-navy flex h-[46px] items-center justify-center gap-2.5 rounded-full text-[15px] font-medium transition-transform active:translate-y-px"
                  >
                    <GitHubMark />
                    Continue with GitHub
                  </a>
                )}
                {methods.google && (
                  <Button variant="outline" className="h-[46px] rounded-xl text-[15px]" asChild>
                    <a href={googleOAuthUrl()}>Continue with Google</a>
                  </Button>
                )}
              </div>
              <div className="my-6 flex items-center gap-3.5 text-[13.5px] text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
                or use email
              </div>
            </>
          )}

          <form noValidate onSubmit={submit} className={social ? 'grid gap-4' : 'mt-7 grid gap-4'}>
            {fields.map((f) => (
              <div key={f} className="grid gap-[7px]">
                <Label htmlFor={f} className="text-sm font-medium">
                  {f === 'name' ? 'Name' : f === 'email' ? 'Email' : 'Password'}
                </Label>
                <Input
                  id={f}
                  name={f}
                  type={f === 'password' ? 'password' : f === 'email' ? 'email' : 'text'}
                  autoComplete={f === 'name' ? 'name' : f === 'email' ? 'email' : isSignup ? 'new-password' : 'current-password'}
                  value={values[f]}
                  aria-invalid={shown[f] ? true : undefined}
                  aria-describedby={shown[f] ? `${f}-error` : f === 'password' && isSignup ? 'pw-hint' : undefined}
                  onChange={(e) => {
                    const value = e.target.value
                    setValues((v) => ({ ...v, [f]: value }))
                    if (shown[f]) setShown((s) => ({ ...s, [f]: check(mode, f, value) }))
                  }}
                  onBlur={() => values[f] && setShown((s) => ({ ...s, [f]: check(mode, f, values[f]) }))}
                  className="h-[46px] rounded-xl bg-card px-3.5 text-base shadow-none hover:border-muted-foreground/60 md:text-base"
                />
                {shown[f] ? (
                  <p id={`${f}-error`} className="text-[13px] text-destructive">
                    {shown[f]}
                  </p>
                ) : (
                  f === 'password' &&
                  isSignup && (
                    <p id="pw-hint" className="text-[13px] text-muted-foreground">
                      At least 12 characters.
                    </p>
                  )
                )}
              </div>
            ))}
            {error && (
              <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-[14px] text-destructive">
                {error}
              </p>
            )}
            <Button
              type="submit"
              disabled={busy}
              variant={social ? 'outline' : 'default'}
              className={social ? "mt-2 h-[46px] rounded-full text-[15px] shadow-none" : "pill-navy mt-2 h-[46px] rounded-full text-[15px] border-0"}
            >
              {busy ? 'One moment…' : isSignup ? 'Create account' : 'Log in'}
            </Button>
          </form>
        </div>
      </main>
    </div>
  )
}

