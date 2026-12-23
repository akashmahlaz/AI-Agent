// Settings > Model providers: every provider the server can call, with
// search, connect (the server checks the key by fetching the models),
// refresh, disconnect, and the default model for new chats.
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, ExternalLink, Eye, EyeOff, LoaderCircle, RefreshCw, Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, post } from '@/lib/api'
import { providersQuery, type ProviderProfile } from '@/lib/queries'
import { cn } from '@/lib/utils'

interface ProviderMeta {
  id: string
  name: string
  blurb: string
  keyUrl: string
  placeholder: string
  kind: 'gateway' | 'direct'
  /** Tile colors for the letter mark. */
  tone: string
}

// The providers the Rust server knows how to call (default_provider_base_url).
const CATALOG: ProviderMeta[] = [
  { id: 'openrouter', name: 'OpenRouter', blurb: 'One key for hundreds of models from every lab.', keyUrl: 'https://openrouter.ai/keys', placeholder: 'sk-or-…', kind: 'gateway', tone: 'bg-blue-950 text-blue-100' },
  { id: 'github', name: 'GitHub Models', blurb: 'Models from the GitHub Models marketplace, with a GitHub token.', keyUrl: 'https://github.com/settings/personal-access-tokens/new', placeholder: 'github_pat_…', kind: 'gateway', tone: 'bg-zinc-900 text-white' },
  { id: 'openai', name: 'OpenAI', blurb: 'GPT and o-series models.', keyUrl: 'https://platform.openai.com/api-keys', placeholder: 'sk-…', kind: 'direct', tone: 'bg-emerald-950 text-emerald-100' },
  { id: 'anthropic', name: 'Anthropic', blurb: 'Claude models.', keyUrl: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-…', kind: 'direct', tone: 'bg-orange-100 text-orange-800' },
  { id: 'google', name: 'Google Gemini', blurb: 'Gemini models through Google AI Studio.', keyUrl: 'https://aistudio.google.com/apikey', placeholder: 'AIza…', kind: 'direct', tone: 'bg-sky-100 text-sky-800' },
  { id: 'deepseek', name: 'DeepSeek', blurb: 'DeepSeek chat and reasoning models.', keyUrl: 'https://platform.deepseek.com/api_keys', placeholder: 'sk-…', kind: 'direct', tone: 'bg-cyan-100 text-cyan-800' },
  { id: 'groq', name: 'Groq', blurb: 'Very fast open models on Groq hardware.', keyUrl: 'https://console.groq.com/keys', placeholder: 'gsk_…', kind: 'direct', tone: 'bg-rose-100 text-rose-800' },
  { id: 'xai', name: 'xAI', blurb: 'Grok models.', keyUrl: 'https://console.x.ai', placeholder: 'xai-…', kind: 'direct', tone: 'bg-zinc-200 text-zinc-900' },
  { id: 'mistral', name: 'Mistral', blurb: 'Mistral and Codestral models.', keyUrl: 'https://console.mistral.ai/api-keys', placeholder: 'Mistral API key', kind: 'direct', tone: 'bg-amber-100 text-amber-800' },
  { id: 'minimax', name: 'MiniMax', blurb: 'MiniMax text models.', keyUrl: 'https://www.minimax.io/platform', placeholder: 'MiniMax API key', kind: 'direct', tone: 'bg-violet-100 text-violet-800' },
]

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

export function ProvidersSettings() {
  const { data } = useQuery(providersQuery)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const profiles = useMemo(() => new Map((data?.profiles ?? []).map((p) => [p.provider, p])), [data])
  const query = q.trim().toLowerCase()
  const match = (p: ProviderMeta) => !query || `${p.name} ${p.id} ${p.blurb}`.toLowerCase().includes(query)
  const groups: [string, ProviderMeta[]][] = [
    ['Connected', CATALOG.filter((p) => profiles.has(p.id) && match(p))],
    ['Gateways', CATALOG.filter((p) => !profiles.has(p.id) && p.kind === 'gateway' && match(p))],
    ['Model providers', CATALOG.filter((p) => !profiles.has(p.id) && p.kind === 'direct' && match(p))],
  ]

  return (
    <div className="grid gap-6">
      <DefaultModel profiles={data?.profiles ?? []} current={data?.defaultModel ?? ''} />
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search providers" aria-label="Search providers" className="pl-9" />
      </div>
      {groups.map(([title, list]) =>
        list.length === 0 ? null : (
          <section key={title} className="grid gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
            <ul className="divide-y rounded-xl border bg-card">
              {list.map((p) => (
                <ProviderRow
                  key={p.id}
                  meta={p}
                  profile={profiles.get(p.id)}
                  open={open === p.id}
                  onToggle={() => setOpen((o) => (o === p.id ? null : p.id))}
                />
              ))}
            </ul>
          </section>
        ),
      )}
      {groups.every(([, l]) => l.length === 0) && <p className="text-sm text-muted-foreground">No provider matches.</p>}
    </div>
  )
}

function Mark({ meta }: { meta: ProviderMeta }) {
  return (
    <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold', meta.tone)} aria-hidden>
      {meta.name.slice(0, 1)}
    </span>
  )
}

function ProviderRow({ meta, profile, open, onToggle }: { meta: ProviderMeta; profile?: ProviderProfile; open: boolean; onToggle: () => void }) {
  const qc = useQueryClient()
  const [key, setKey] = useState('')
  const [show, setShow] = useState(false)
  const refresh = () => qc.invalidateQueries({ queryKey: providersQuery.queryKey })
  const connect = useMutation({
    mutationFn: (apiKey?: string) => post('/providers', { action: 'connect', provider: meta.id, apiKey }),
    onSuccess: () => {
      setKey('')
      void refresh()
    },
  })
  const disconnect = useMutation({
    mutationFn: () => api(`/providers/${meta.id}/profiles/${profile!.profileId}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })
  const busy = connect.isPending || disconnect.isPending
  const failure = connect.error ?? disconnect.error

  return (
    <li>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40">
        <Mark meta={meta} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{meta.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {profile ? `${profile.models.length} ${profile.models.length === 1 ? 'model' : 'models'}` : meta.blurb}
          </span>
        </span>
        {profile && (
          <span className="flex items-center gap-1 rounded-full bg-[var(--success)]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--success)]">
            <Check className="size-3" />
            Connected
          </span>
        )}
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="grid gap-3 border-t bg-muted/20 px-4 py-4">
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (key.trim()) connect.mutate(key.trim())
            }}
          >
            <div className="flex items-center justify-between">
              <label htmlFor={`key-${meta.id}`} className="text-sm font-medium">
                {profile ? 'Replace API key' : 'API key'}
              </label>
              <a href={meta.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                Get a key <ExternalLink className="size-3" />
              </a>
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Input
                  id={`key-${meta.id}`}
                  type={show ? 'text' : 'password'}
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={meta.placeholder}
                  className="pr-9 font-mono text-xs"
                  disabled={busy}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? 'Hide key' : 'Show key'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              <Button type="submit" disabled={busy || !key.trim()}>
                {connect.isPending && key ? <LoaderCircle className="animate-spin" /> : <Check />}
                {profile ? 'Save' : 'Connect'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">The server checks the key by fetching your models, then keeps it on the server.</p>
          </form>
          {failure && <p className="text-sm text-destructive">{errorText(failure)}</p>}
          {profile && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => connect.mutate(undefined)}>
                <RefreshCw className={cn(connect.isPending && !key && 'animate-spin')} />
                Refresh models
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => disconnect.mutate()} className="text-destructive hover:text-destructive">
                <Trash2 />
                Disconnect
              </Button>
            </div>
          )}
          {profile && profile.models.length > 0 && (
            <p className="line-clamp-2 text-xs text-muted-foreground">{profile.models.slice(0, 12).join(', ')}{profile.models.length > 12 && ` and ${profile.models.length - 12} more`}</p>
          )}
        </div>
      )}
    </li>
  )
}

function DefaultModel({ profiles, current }: { profiles: ProviderProfile[]; current: string }) {
  const qc = useQueryClient()
  const [manual, setManual] = useState('')
  const setDefault = useMutation({
    mutationFn: (model: string) => post('/providers', { action: 'set-default', model }),
    onSuccess: () => {
      setManual('')
      void qc.invalidateQueries({ queryKey: providersQuery.queryKey })
    },
  })
  if (profiles.length === 0) {
    return (
      <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        Connect a provider below to start chatting. Its models appear here so you can pick the default.
      </div>
    )
  }
  const names = new Map(CATALOG.map((p) => [p.id, p.name]))
  const manualOk = /^[\w.-]+\/\S+$/.test(manual.trim()) && profiles.some((p) => manual.trim().startsWith(p.provider + '/'))
  return (
    <div className="grid gap-3 rounded-xl border bg-card p-4">
      <div>
        <p className="text-sm font-medium">Default model</p>
        <p className="text-xs text-muted-foreground">New chats start with this one; you can switch per chat.</p>
      </div>
      <select
        value={current}
        disabled={setDefault.isPending}
        onChange={(e) => setDefault.mutate(e.target.value)}
        aria-label="Default model"
        className="h-9 rounded-md border bg-transparent px-2 text-sm"
      >
        {current && !profiles.some((p) => p.models.some((m) => `${p.provider}/${m}` === current)) && <option value={current}>{current}</option>}
        {profiles.map((p) => (
          <optgroup key={p.provider} label={names.get(p.provider) ?? p.provider}>
            {p.models.map((m) => (
              <option key={m} value={`${p.provider}/${m}`}>
                {m}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (manualOk) setDefault.mutate(manual.trim())
        }}
      >
        <Input
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder="Or type a model ID, like openrouter/anthropic/claude-sonnet-4"
          aria-label="Model ID"
          className="font-mono text-xs"
        />
        <Button type="submit" variant="outline" disabled={!manualOk || setDefault.isPending}>
          Use
        </Button>
      </form>
      {setDefault.error && <p className="text-sm text-destructive">{errorText(setDefault.error)}</p>}
    </div>
  )
}
