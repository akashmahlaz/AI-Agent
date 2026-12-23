import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from '@tanstack/react-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, post } from '@/lib/api'
import { githubQuery, providersQuery } from '@/lib/queries'

export const Route = createFileRoute('/_app/settings')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(providersQuery)
    void context.queryClient.prefetchQuery(githubQuery)
  },
  component: SettingsPage,
})

// Providers the Rust server knows how to call (see provider_base_url).
const PROVIDERS = ['deepseek', 'openai', 'anthropic', 'openrouter', 'google', 'groq', 'xai', 'mistral', 'minimax'] as const

function SettingsPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-2xl gap-8 px-4 pb-10 pt-14">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <ModelProviders />
        <GitHub />
      </div>
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4 rounded-xl border bg-card p-5">
      <div>
        <h2 className="font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  )
}

function ModelProviders() {
  const qc = useQueryClient()
  const { data } = useQuery(providersQuery)
  const setDefault = useMutation({
    mutationFn: (model: string) => post('/providers', { action: 'set-default', model }),
    onSuccess: () => qc.invalidateQueries({ queryKey: providersQuery.queryKey }),
  })
  const form = useForm({
    defaultValues: { provider: 'deepseek' as string, apiKey: '' },
    onSubmit: async ({ value, formApi }) => {
      await post('/providers', { action: 'connect', provider: value.provider, apiKey: value.apiKey.trim() })
      formApi.reset()
      await qc.invalidateQueries({ queryKey: providersQuery.queryKey })
    },
  })
  const allModels = (data?.profiles ?? []).flatMap((p) => p.models.map((m) => `${p.provider}/${m}`))

  return (
    <Section title="Model providers" hint="Your keys stay on the server and are only sent to that provider.">
      {(data?.profiles.length ?? 0) > 0 && (
        <ul className="grid gap-2">
          {data!.profiles.map((p) => (
            <li key={p.profileId} className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2 text-sm">
              <span className="font-medium capitalize">{p.provider}</span>
              <span className="text-muted-foreground">{p.models.length} models</span>
            </li>
          ))}
        </ul>
      )}
      {allModels.length > 0 && (
        <div className="grid gap-1.5">
          <Label htmlFor="default-model">Default model</Label>
          <select
            id="default-model"
            value={data?.defaultModel}
            disabled={setDefault.isPending}
            onChange={(e) => setDefault.mutate(e.target.value)}
            className="h-9 rounded-md border bg-transparent px-2 text-sm"
          >
            {allModels.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </div>
      )}
      <form
        className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault()
          void form.handleSubmit()
        }}
      >
        <form.Field
          name="provider"
          children={(f) => (
            <div className="grid gap-1.5">
              <Label htmlFor="provider">Provider</Label>
              <select
                id="provider"
                value={f.state.value}
                onChange={(e) => f.handleChange(e.target.value)}
                className="h-9 rounded-md border bg-transparent px-2 text-sm capitalize"
              >
                {PROVIDERS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </div>
          )}
        />
        <form.Field
          name="apiKey"
          validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : 'Paste an API key') }}
          children={(f) => (
            <div className="grid gap-1.5">
              <Label htmlFor="apiKey">API key</Label>
              <Input
                id="apiKey"
                type="password"
                autoComplete="off"
                value={f.state.value}
                onChange={(e) => f.handleChange(e.target.value)}
                aria-invalid={f.state.meta.errors.length > 0}
              />
            </div>
          )}
        />
        <form.Subscribe
          selector={(s) => [s.isSubmitting, s.errorMap.onSubmit] as const}
          children={([submitting]) => (
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Checking…' : 'Connect'}
            </Button>
          )}
        />
      </form>
    </Section>
  )
}

function GitHub() {
  const qc = useQueryClient()
  const { data } = useQuery(githubQuery)
  const disconnect = useMutation({
    mutationFn: () => api('/integrations/github/disconnect', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: githubQuery.queryKey }),
  })
  const form = useForm({
    defaultValues: { token: '' },
    onSubmit: async ({ value, formApi }) => {
      await post('/integrations/github/token', { token: value.token.trim() })
      formApi.reset()
      await qc.invalidateQueries({ queryKey: githubQuery.queryKey })
    },
  })

  if (data?.connected) {
    return (
      <Section title="GitHub" hint="The agent uses this to read repos and open pull requests.">
        <div className="flex items-center justify-between text-sm">
          <span>
            Connected as <span className="font-medium">{data.login ?? 'your account'}</span>
          </span>
          <Button variant="outline" size="sm" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
            Disconnect
          </Button>
        </div>
      </Section>
    )
  }
  return (
    <Section title="GitHub" hint="Paste a fine-grained personal access token with access to the repos you want to work on.">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void form.handleSubmit()
        }}
      >
        <form.Field
          name="token"
          children={(f) => (
            <Input
              type="password"
              autoComplete="off"
              aria-label="GitHub token"
              placeholder="github_pat_…"
              value={f.state.value}
              onChange={(e) => f.handleChange(e.target.value)}
            />
          )}
        />
        <form.Subscribe
          selector={(s) => s.isSubmitting}
          children={(submitting) => (
            <Button type="submit" disabled={submitting}>
              Connect
            </Button>
          )}
        />
      </form>
    </Section>
  )
}
