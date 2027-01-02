// The companies whose models lovecode offers: what each brings and costs, and
// to pause, change, add or remove one. What changes here changes for everyone
// at once, also on pages that are open.
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Dialog, Tag } from '@/app/ui-kit'
import Mark from '@/components/settings/provider-icon'
import { ProviderTiles } from '@/components/settings/provider-tiles'
import { cost, post, put, say, when, type ApiStyle, type Brought, type Models, type Provider } from './api'
import { Actions } from './bits'

/** The ones people use most, and where each gives its keys; any other works too. */
const KNOWN: [name: string, url: string, style: ApiStyle, keys: string][] = [
  ['OpenRouter', 'https://openrouter.ai/api/v1', 'openai', 'https://openrouter.ai/keys'],
  ['OpenAI', 'https://api.openai.com/v1', 'responses', 'https://platform.openai.com/api-keys'],
  ['Anthropic', 'https://api.anthropic.com/v1', 'anthropic', 'https://console.anthropic.com/settings/keys'],
  ['Google', 'https://generativelanguage.googleapis.com/v1beta/openai', 'openai', 'https://aistudio.google.com/apikey'],
  ['DeepSeek', 'https://api.deepseek.com/v1', 'openai', 'https://platform.deepseek.com/api_keys'],
  ['Moonshot', 'https://api.moonshot.ai/v1', 'openai', 'https://platform.moonshot.ai/console/api-keys'],
  ['Z.ai', 'https://api.z.ai/api/paas/v4', 'openai', 'https://z.ai/manage-apikey/apikey-list'],
  ['Groq', 'https://api.groq.com/openai/v1', 'openai', 'https://console.groq.com/keys'],
  ['xAI', 'https://api.x.ai/v1', 'openai', 'https://console.x.ai'],
  ['Mistral', 'https://api.mistral.ai/v1', 'openai', 'https://console.mistral.ai/api-keys'],
  ['Together', 'https://api.together.xyz/v1', 'openai', 'https://api.together.ai/settings/api-keys'],
  ['Fireworks', 'https://api.fireworks.ai/inference/v1', 'openai', 'https://app.fireworks.ai/settings/users/api-keys'],
]
const OTHER = 'Another one'
const STYLE: Record<ApiStyle, string> = { openai: 'OpenAI chat completions', responses: 'OpenAI responses', anthropic: 'Anthropic messages' }

const many = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`

export function Providers({ d, change, onEdit, onRemove }: {
  d: Models
  change: (work: () => Promise<unknown>, done: string) => Promise<void>
  onEdit: (p: Provider | 'new') => void
  onRemove: (p: Provider) => void
}) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState('')
  const run = (id: string, work: () => Promise<unknown>, done: string) => (setBusy(id), void change(work, done).finally(() => setBusy('')))
  const pause = (p: Provider) => {
    const enabled = !p.enabled
    // Shown at once; the list is read again after, whatever came of it.
    qc.setQueryData<Models>(['platform', '/platform/models'], (o) => o && { ...o, providers: o.providers.map((x) => (x.id === p.id ? { ...x, enabled } : x)) })
    const n = d.models.filter((m) => m.providerId === p.id && m.enabled && m.listed).length
    run(
      p.id,
      async () => {
        try {
          await put(`/platform/providers/${p.id}/enabled`, { enabled })
        } catch (e) {
          void qc.invalidateQueries({ queryKey: ['platform', '/platform/models'] })
          throw e
        }
      },
      enabled ? `${p.name} is on. Everyone has its ${many(n, 'model')} again.` : `${p.name} is paused. Nobody sees it or its ${many(n, 'model')} now.`,
    )
  }
  const open = (p: Provider) => {
    const enabled = !p.unlimited
    run(p.id, () => put(`/platform/providers/${p.id}/unlimited`, { enabled }), enabled ? `${p.name} takes no credits now. You still pay for it.` : `${p.name} takes credits again.`)
  }
  const on = d.providers.filter((p) => p.enabled).length
  return (
    <section className="blk">
      <h2>
        Providers
        {d.providers.length > 0 && <small>{on === d.providers.length ? `${on} on` : `${on} on, ${d.providers.length - on} paused`}</small>}
        <span className="sp" />
        <button type="button" className="btn sm pri" onClick={() => onEdit('new')}>
          Add provider
        </button>
      </h2>
      <div className="card">
        {!d.providers.length && <div className="empty">No provider yet, so people need a key of their own. Add one with its API key.</div>}
        {d.providers.map((p) => {
          const all = d.models.filter((m) => m.providerId === p.id)
          const shown = all.filter((m) => m.enabled && m.listed).length
          const used = all.reduce((n, m) => n + m.costMicros, 0)
          const asked = all.reduce((n, m) => n + m.requests, 0)
          return (
            <div key={p.id} className={p.enabled ? 'row prov' : 'row prov paused'}>
              <Mark name={`${p.name} ${p.baseUrl}`} size={30} />
              <div className="rl">
                <b>
                  {p.name} {!p.enabled ? <Tag>Paused</Tag> : p.syncError ? <Tag tone="warn">Needs a look</Tag> : <Tag tone="ok">On</Tag>} {p.unlimited && <Tag tone="blue">Unlimited</Tag>}
                </b>
                <small>
                  {p.enabled ? many(shown, 'model') : `${many(shown, 'model')}, hidden from everyone`}. {asked ? `${cost(used)} this month for ${many(asked, 'request')}.` : 'Not used this month.'}
                </small>
                {p.syncError ? <small className="warn">Its models couldn’t be read: {p.syncError}</small> : p.syncedAt && <small>Models read {when(p.syncedAt)}</small>}
              </div>
              <div className="rc">
                <button type="button" className="btn sm ghost" disabled={busy === p.id} title={p.unlimited ? 'Its models take people’s credits again' : 'Everyone can use its models without credits. You pay what they use.'} onClick={() => open(p)}>
                  {p.unlimited ? 'Count credits' : 'Make unlimited'}
                </button>
                <button type="button" className="btn sm ghost" disabled={busy === p.id || !p.enabled} onClick={() => run(p.id, () => post(`/platform/providers/${p.id}/sync`, {}), `${p.name} is up to date`)}>
                  Refresh models
                </button>
                <button type="button" className="btn sm ghost" onClick={() => onEdit(p)}>
                  Edit
                </button>
                <button type="button" className="btn sm ghost red" onClick={() => onRemove(p)}>
                  Remove
                </button>
                <button type="button" className={p.enabled ? 'btn sm' : 'btn sm pri'} disabled={busy === p.id} onClick={() => pause(p)}>
                  {p.enabled ? 'Pause' : 'Turn on'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function ProviderDialog({ p, onClose, onSaved }: { p: Provider | null; onClose: () => void; onSaved: (t: string) => Promise<void> }) {
  const [pick, setPick] = useState(p ? OTHER : '')
  const [f, setF] = useState({ name: p?.name ?? '', baseUrl: p?.baseUrl ?? '', apiStyle: p?.apiStyle ?? ('openai' as ApiStyle), authHeader: p?.authHeader ?? '', apiKey: '' })
  const set = (v: Partial<typeof f>) => setF((o) => ({ ...o, ...v }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // One we know needs only its key.
  const known = KNOWN.find((k) => k[0] === pick)
  const choose = (name: string) => {
    const k = KNOWN.find((x) => x[0] === name)
    setPick(name)
    setErr('')
    set(k ? { name: k[0], baseUrl: k[1], apiStyle: k[2], authHeader: '' } : { name: '', baseUrl: '' })
  }
  const save = async () => {
    setBusy(true)
    setErr('')
    const body = { ...f, authHeader: f.authHeader || null, apiKey: f.apiKey || null }
    try {
      const r = p ? await put<Brought>(`/platform/providers/${p.id}`, body) : await post<Brought>('/platform/providers', body)
      await onSaved(r.why ? `${f.name} is saved, but its models couldn’t be read. ${r.why}` : r.models ? `${f.name}: everyone can use its ${many(r.models, 'model')} now` : 'Provider saved')
      onClose()
    } catch (e) {
      setErr(say(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      wide={!p}
      onClose={onClose}
      title={p ? `Edit ${p.name}` : 'Add provider'}
      sub={p ? 'A new key is tried before it replaces the saved one.' : 'The key is tried first. Then everyone has all its models, at the provider’s own prices.'}
      actions={<Actions busy={busy} ok={p ? 'Save' : 'Add provider'} />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        if (pick) void save()
        else setErr('Choose the provider first.')
        return false
      }}
    >
      {!p && <ProviderTiles items={[...KNOWN.map((k) => ({ id: k[0], name: k[0] })), { id: OTHER, name: OTHER }]} value={pick} onPick={choose} />}
      {pick && !known && (
        <>
          <div className="grid2">
            <div className="fld">
              <label htmlFor="pv-name">Name</label>
              <input id="pv-name" className="inp" required maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} />
            </div>
            <div className="fld">
              <label htmlFor="pv-style">Speaks</label>
              <select id="pv-style" className="sel" value={f.apiStyle} onChange={(e) => set({ apiStyle: e.target.value as ApiStyle })}>
                {(Object.keys(STYLE) as ApiStyle[]).map((s) => (
                  <option key={s} value={s}>
                    {STYLE[s]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="fld">
            <label htmlFor="pv-url">Address</label>
            <input id="pv-url" className="inp mono" type="url" required placeholder="https://api.example.com/v1" value={f.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} />
          </div>
          <div className="fld">
            <label htmlFor="pv-head">Key header, if it isn’t Authorization</label>
            <input id="pv-head" className="inp mono" placeholder="Authorization" value={f.authHeader} onChange={(e) => set({ authHeader: e.target.value })} />
          </div>
        </>
      )}
      {pick && (
        <div className="fld">
          <label htmlFor="pv-key">{p ? 'New API key' : `${known ? `${pick} ` : ''}API key`}</label>
          <input key={pick} id="pv-key" className="inp mono" type="password" autoComplete="off" autoFocus={!!known} required={!p} placeholder={p ? 'Leave empty to keep the saved key' : ''} value={f.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />
          <span className="hint">
            Stored encrypted, and never shown again.{' '}
            {known && (
              <a href={known[3]} target="_blank" rel="noreferrer" className="lnk">
                Get a key from {pick}
              </a>
            )}
          </span>
        </div>
      )}
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}
