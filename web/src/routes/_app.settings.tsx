import { useState } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from '@tanstack/react-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ProvidersSettings } from '@/components/settings/providers-settings'
import { Toaster } from '@/components/ui/sonner'
import { api, post } from '@/lib/api'
import { githubQuery, memoryQuery, personaQuery, providersQuery, skillsQuery, type Memory } from '@/lib/queries'
import { FileText, FolderGit2, ShieldCheck, Sparkles, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { connectGitHub } from '@/lib/github'

export const Route = createFileRoute('/_app/settings')({
  validateSearch: (s: Record<string, unknown>): { tab?: Tab } => ({
    tab: TABS.some((t) => t.id === s.tab) ? (s.tab as Tab) : undefined,
  }),
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(providersQuery)
    void context.queryClient.prefetchQuery(githubQuery)
    void context.queryClient.prefetchQuery(personaQuery)
    void context.queryClient.prefetchQuery(memoryQuery)
    void context.queryClient.prefetchQuery(skillsQuery)
  },
  component: SettingsPage,
})

const TABS = [
  { id: 'providers', label: 'Providers', icon: ShieldCheck },
  { id: 'github', label: 'GitHub', icon: FolderGit2 },
  { id: 'instructions', label: 'Instructions', icon: FileText },
  { id: 'memory', label: 'Memory', icon: Sparkles },
] as const
type Tab = (typeof TABS)[number]['id']

// The same header and tab bar as the old app's settings layout.
function SettingsPage() {
  const { tab = 'providers' } = Route.useSearch()
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border bg-background/80 backdrop-blur-sm">
        <div className="mx-auto max-w-5xl px-4 pt-14 pb-5 lg:px-6">
          <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Manage providers, GitHub, and how your agent works</p>
        </div>
        <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-4 lg:px-6">
          {TABS.map(({ id, label, icon: Icon }) => (
            <Link
              key={id}
              to="/settings"
              search={{ tab: id }}
              className={cn(
                'group relative -mb-px flex items-center gap-2 border-b-2 px-3 py-3 text-sm transition-colors',
                tab === id ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-4" />
              {label}
            </Link>
          ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-5xl gap-8 px-4 py-6 lg:px-6">
          {tab === 'providers' && <ProvidersSettings />}
          {tab === 'github' && <GitHub />}
          {tab === 'instructions' && <Instructions />}
          {tab === 'memory' && (
            <>
              <Memories />
              <Skills />
            </>
          )}
        </div>
      </div>
      <Toaster position="bottom-right" />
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

function GitHub() {
  const qc = useQueryClient()
  const { data } = useQuery(githubQuery)
  const [error, setError] = useState<string | null>(null)
  const disconnect = useMutation({
    mutationFn: () => api('/integrations/github/disconnect', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: githubQuery.queryKey }),
  })
  const connect = () => {
    setError(null)
    connectGitHub().catch((e: unknown) => setError(errorText(e)))
  }
  return (
    <Section title="GitHub" hint="Install the Operon GitHub App on the repositories the agent may work on. It reads them and opens pull requests; nothing else.">
      {data?.connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span>
            Connected{data.login ? <> to <span className="font-medium">{data.login}</span></> : null}
          </span>
          <div className="flex gap-2">
            {data.manageUrl && (
              <Button variant="outline" size="sm" asChild>
                <a href={data.manageUrl} target="_blank" rel="noreferrer">
                  Choose repositories
                </a>
              </Button>
            )}
            <Button variant="ghost" size="sm" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
              Disconnect
            </Button>
          </div>
        </div>
      ) : data?.app === false ? (
        <p className="text-sm text-muted-foreground">The GitHub App isn't set up on this server yet.</p>
      ) : (
        <div>
          <Button onClick={connect}>Connect GitHub</Button>
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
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
