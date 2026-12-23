import { useForm } from '@tanstack/react-form'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, googleOAuthUrl, login, signup } from '@/lib/api'

const emailOk = (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? undefined : 'Enter a valid email address')

export function AuthForm({ mode, next }: { mode: 'login' | 'signup'; next?: string }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const isSignup = mode === 'signup'
  const { data: methods } = useQuery({
    queryKey: ['auth-methods'],
    queryFn: () => api<{ google: boolean; github: boolean }>('/auth/methods'),
    staleTime: Infinity,
  })

  const form = useForm({
    defaultValues: { name: '', email: '', password: '' },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        if (isSignup) await signup(value.name.trim(), value.email.trim(), value.password)
        else await login(value.email.trim(), value.password)
        await navigate({ to: next && next.startsWith('/') ? next : '/chat', replace: true })
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Something went wrong')
      }
    },
  })

  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/40 px-4">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <img src="/logo.webp" alt="" width={40} height={40} className="size-10" />
          <h1 className="text-xl font-semibold tracking-tight">
            {isSignup ? 'Create your account' : 'Welcome back'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isSignup ? 'Start coding with your cloud agent.' : 'Sign in to continue to Operon.'}
          </p>
        </div>

        {/* Only offered when the server has Google sign-in set up. */}
        {methods?.google && (
          <>
            <Button variant="outline" className="w-full" asChild>
              <a href={googleOAuthUrl()}>Continue with Google</a>
            </Button>
            <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or with email
              <span className="h-px flex-1 bg-border" />
            </div>
          </>
        )}

        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void form.handleSubmit()
          }}
        >
          {isSignup && (
            <form.Field
              name="name"
              validators={{ onBlur: ({ value }) => (value.trim() ? undefined : 'Tell us your name') }}
              children={(field) => (
                <Field label="Name" error={field.state.meta.errors[0]}>
                  <Input
                    id={field.name}
                    autoComplete="name"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                </Field>
              )}
            />
          )}
          <form.Field
            name="email"
            validators={{ onBlur: ({ value }) => emailOk(value.trim()) }}
            children={(field) => (
              <Field label="Email" error={field.state.meta.errors[0]}>
                <Input
                  id={field.name}
                  type="email"
                  autoComplete="email"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </Field>
            )}
          />
          <form.Field
            name="password"
            validators={{
              onBlur: ({ value }) =>
                isSignup && value.length < 12 ? 'Use at least 12 characters' : value ? undefined : 'Enter your password',
            }}
            children={(field) => (
              <Field label="Password" error={field.state.meta.errors[0]}>
                <Input
                  id={field.name}
                  type="password"
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </Field>
            )}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <form.Subscribe
            selector={(s) => [s.canSubmit, s.isSubmitting] as const}
            children={([canSubmit, isSubmitting]) => (
              <Button type="submit" disabled={!canSubmit || isSubmitting} className="w-full">
                {isSubmitting ? 'Please wait…' : isSignup ? 'Create account' : 'Sign in'}
              </Button>
            )}
          />
        </form>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          {isSignup ? 'Already have an account? ' : 'New to Operon? '}
          <Link to={isSignup ? '/login' : '/signup'} className="font-medium text-primary hover:underline">
            {isSignup ? 'Sign in' : 'Create one'}
          </Link>
        </p>
      </div>
    </main>
  )
}

function Field({ label, error, children }: { label: string; error?: unknown; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      {children}
      {typeof error === 'string' && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
