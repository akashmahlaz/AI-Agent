import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from '@tanstack/react-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api, post } from '@/lib/api'
import { githubQuery, memoryQuery, personaQuery, providersQuery, skillsQuery, type Memory } from '@/lib/queries'
import { X } from 'lucide-react'

export const Route = createFileRoute('/_app/settings')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(providersQuery)
    void context.queryClient.prefetchQuery(githubQuery)
    void context.queryClient.prefetchQuery(personaQuery)
    void context.queryClient.prefetchQuery(memoryQuery)
    void context.queryClient.prefetchQuery(skillsQuery)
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
        <Instructions />
        <Memories />
        <Skills />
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

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

function ModelProviders() {
  const qc = useQueryClient()
  const { data } = useQuery(providersQuery)
  const setDefault = useMutation({
    mutationFn: (model: string) => post('/providers', { action: 'set-default', model }),
    onSuccess: () => qc.invalidateQueries({ queryKey: providersQuery.queryKey }),
  })
  const form = useForm({
    defaultValues: { provider: 'deepseek' as string, apiKey: '' },
    validators: {
      // The server checks the key with the provider; its answer becomes the form error.
      onSubmitAsync: async ({ value }) => {
        if (!value.apiKey.trim()) return { fields: { apiKey: 'Paste an API key' } }
        try {
          await post('/providers', { action: 'connect', provider: value.provider, apiKey: value.apiKey.trim() })
          return null
        } catch (e) {
          return { form: errorText(e) }
        }
      },
    },
    onSubmit: async ({ formApi }) => {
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
              {typeof f.state.meta.errors[0] === 'string' && (
                <p className="text-xs text-destructive">{f.state.meta.errors[0]}</p>
              )}
            </div>
          )}
        />
        <form.Subscribe
          selector={(s) => s.isSubmitting}
          children={(submitting) => (
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Checking…' : 'Connect'}
            </Button>
          )}
        />
        <form.Subscribe
          selector={(s) => s.errorMap.onSubmit}
          children={(err) =>
            typeof err === 'string' ? <p className="text-sm text-destructive sm:col-span-3">{err}</p> : null
          }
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
    validators: {
      onSubmitAsync: async ({ value }) => {
        if (!value.token.trim()) return { form: 'Paste a GitHub token' }
        try {
          await post('/integrations/github/token', { token: value.token.trim() })
          return null
        } catch (e) {
          return { form: errorText(e) }
        }
      },
    },
    onSubmit: async ({ formApi }) => {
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
      <form.Subscribe
          selector={(s) => s.errorMap.onSubmit}
          children={(err) =>
            typeof err === 'string' ? <p className="text-sm text-destructive sm:col-span-3">{err}</p> : null
          }
        />
    </Section>
  )
}

function Instructions() {
  const { data, isLoading } = useQuery(personaQuery)
  if (isLoading || !data) return null
  return <InstructionsForm initial={data.instructions} />
}

const MAX_INSTRUCTIONS = 8000

function InstructionsForm({ initial }: { initial: string }) {
  const qc = useQueryClient()
  const form = useForm({
    defaultValues: { instructions: initial },
    validators: {
      onSubmitAsync: async ({ value }) => {
        if (value.instructions.length > MAX_INSTRUCTIONS) return { form: `Keep it under ${MAX_INSTRUCTIONS} characters` }
        try {
          const saved = await api<{ instructions: string }>('/persona', {
            method: 'PUT',
            body: JSON.stringify({ instructions: value.instructions }),
          })
          qc.setQueryData(personaQuery.queryKey, saved)
          return null
        } catch (e) {
          return { form: errorText(e) }
        }
      },
    },
    onSubmit: ({ value, formApi }) => formApi.reset({ instructions: value.instructions.trim() }),
  })
  return (
    <Section title="Instructions" hint="The agent follows these in every chat: your stack, code style, how to test, what to avoid.">
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void form.handleSubmit()
        }}
      >
        <form.Field
          name="instructions"
          children={(f) => (
            <Textarea
              aria-label="Instructions"
              rows={6}
              placeholder="Use TypeScript strict mode. Run npm test before opening a pull request."
              value={f.state.value}
              onChange={(e) => f.handleChange(e.target.value)}
            />
          )}
        />
        <div className="flex items-center justify-between gap-3">
          <form.Subscribe
            selector={(s) => [s.errorMap.onSubmit, s.values.instructions.length] as const}
            children={([err, length]) =>
              typeof err === 'string' ? (
                <p className="text-sm text-destructive">{err}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {length} / {MAX_INSTRUCTIONS}
                </p>
              )
            }
          />
          <form.Subscribe
            selector={(s) => [s.isSubmitting, s.isDefaultValue] as const}
            children={([submitting, unchanged]) => (
              <Button type="submit" size="sm" disabled={submitting || unchanged}>
                {submitting ? 'Saving…' : 'Save'}
              </Button>
            )}
          />
        </div>
      </form>
    </Section>
  )
}

function Memories() {
  const { data = [] } = useQuery(memoryQuery)
  // Forgetting shows at once and comes back if the server refuses.
  const forget = useMutation({
    mutationFn: (id: string) => api(`/memory/${id}`, { method: 'DELETE' }),
    onMutate: async (id, context) => {
      await context.client.cancelQueries({ queryKey: memoryQuery.queryKey })
      const previous = context.client.getQueryData<Memory[]>(memoryQuery.queryKey)
      context.client.setQueryData<Memory[]>(memoryQuery.queryKey, (old) => old?.filter((m) => m.id !== id))
      return { previous }
    },
    onError: (_e, _id, result, context) => context.client.setQueryData(memoryQuery.queryKey, result?.previous),
    onSettled: (_d, _e, _id, _r, context) => context.client.invalidateQueries({ queryKey: memoryQuery.queryKey }),
  })
  return (
    <Section title="Memory" hint="Facts the agent saved to remember across chats. Remove anything that's wrong or out of date.">
      {data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing saved yet.</p>
      ) : (
        <ul className="grid max-h-80 gap-1 overflow-y-auto text-sm">
          {data.map((m) => (
            <li key={m.id} className="group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60">
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{m.content}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Forget this"
                className="opacity-60 group-hover:opacity-100"
                onClick={() => forget.mutate(m.id)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function Skills() {
  const { data = [] } = useQuery(skillsQuery)
  // Skills are learned by the agent; the section shows only once there are some.
  if (data.length === 0) return null
  return (
    <Section title="Skills" hint="Step-by-step routines the agent learned and reuses.">
      <ul className="grid gap-2 text-sm">
        {data.map((s) => (
          <li key={s.id} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0">
              <span className="font-medium">{s.name}</span>
              {s.description && <span className="block truncate text-muted-foreground">{s.description}</span>}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              used {s.invocationCount}×{s.invocationCount > 0 && `, ${Math.round((s.successCount / s.invocationCount) * 100)}% worked`}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}
