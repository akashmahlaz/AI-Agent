import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Dialog, Switch, Tag, useToast } from '@/app/ui-kit'
import { providersQuery } from '@/lib/queries'
import { cost, drop, PLAN, post, put, say, when, type ApiStyle, type Brought, type Model, type Models, type Provider, type Shelf } from './api'
import { Actions, Failed, Head, Pages, Skeleton, useRead } from './bits'

/** Addresses people use most; any other one works too. */
const KNOWN: [name: string, url: string, style: ApiStyle][] = [
  ['OpenRouter', 'https://openrouter.ai/api/v1', 'openai'],
  ['OpenAI', 'https://api.openai.com/v1', 'responses'],
  ['Anthropic', 'https://api.anthropic.com/v1', 'anthropic'],
  ['Google', 'https://generativelanguage.googleapis.com/v1beta/openai', 'openai'],
  ['DeepSeek', 'https://api.deepseek.com/v1', 'openai'],
  ['Moonshot', 'https://api.moonshot.ai/v1', 'openai'],
  ['Z.ai', 'https://api.z.ai/api/paas/v4', 'openai'],
  ['Groq', 'https://api.groq.com/openai/v1', 'openai'],
]
const SIZE = 25
/** Where a model stands in people's list. */
const SHELF: Record<Shelf, string> = { frontier: 'Frontier', best: 'Best', fast: 'Fast' }
const STYLE: Record<ApiStyle, string> = { openai: 'OpenAI chat completions', responses: 'OpenAI responses', anthropic: 'Anthropic messages' }

export function ModelsPage() {
  const q = useRead<Models>('/platform/models')
  const qc = useQueryClient()
  const [prov, setProv] = useState<Provider | 'new' | null>(null)
  const [model, setModel] = useState<Model | 'new' | null>(null)
  const [find, setFind] = useState('')
  const [page, setPage] = useState(0)
  const [gone, setGone] = useState<{ path: string; name: string; text: string } | null>(null)
  const [tries, setTries] = useState<Record<string, { ok?: boolean; say: string }>>({})
  const [busy, setBusy] = useState(false)
  const [node, toast] = useToast()
  const d = q.data
  /** What of a provider reaches people now. */
  const live = (p: Provider) => d?.models.filter((m) => m.providerId === p.id && m.enabled && m.listed).length ?? 0
  const from = (m: Model) => d?.providers.find((p) => p.id === m.providerId)?.name ?? ''
  const words = find.trim().toLowerCase().split(/\s+/)
  const hits = (d?.models ?? []).filter((m) => m.listed && words.every((w) => `${m.name} ${m.model} ${m.description} ${from(m)}`.toLowerCase().includes(w)))
  // A model that several providers have is one model: its rows stay together.
  const bySet = new Map<string, Model[]>()
  for (const m of hits) bySet.set(m.group?.slug ?? m.id, [...(bySet.get(m.group?.slug ?? m.id) ?? []), m])
  const sets = [...bySet.values()].map((ways) => ways.sort((a, b) => (a.group?.place ?? 0) - (b.group?.place ?? 0)))
  const spent = (ways: Model[]) => ways.reduce((n, m) => n + m.costMicros, 0)
  const isDefault = (m: Model) => !!d?.default && m.group?.slug === d.default
  sets.sort((a, b) => Number(isDefault(b[0]!)) - Number(isDefault(a[0]!)) || spent(b) - spent(a) || a[0]!.sort - b[0]!.sort)
  /** How many providers have it, also those the search left out. */
  const ways = (m: Model) => (m.group ? d!.models.filter((o) => o.group?.slug === m.group!.slug).length : 1)
  const total = (k: 'costMicros' | 'requests' | 'unpriced') => (d?.usage ?? []).reduce((n, u) => n + u[k], 0)
  const fresh = async () => {
    await qc.invalidateQueries({ queryKey: ['platform', '/platform/models'] })
    void qc.invalidateQueries({ queryKey: providersQuery.queryKey })
  }
  const change = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work()
      await fresh()
      toast(done)
    } catch (e) {
      toast(say(e))
    }
  }
  const attempt = async (m: Model) => {
    setTries((t) => ({ ...t, [m.id]: { say: 'Asking it…' } }))
    try {
      const r = await post<{ ok: boolean; say: string; ms?: number }>(`/platform/models/${m.id}/try`, {})
      setTries((t) => ({ ...t, [m.id]: { ok: r.ok, say: r.say + (r.ms ? ` ${(r.ms / 1000).toFixed(1)} s.` : '') } }))
    } catch (e) {
      setTries((t) => ({ ...t, [m.id]: { ok: false, say: say(e) } }))
    }
  }
  return (
    <>
      <Head title="lovecode models">Add a provider with its key, and everyone can use all its models at once, on the web and in the terminal. You pay the provider. A model that two of them have shows once, with both names; people can leave the choice to lovecode or pick one. Nobody ever sees a key.</Head>
      {q.isError && !d ? <Failed q={q} /> : !d ? <Skeleton /> : (
        <>
          <section className="blk">
            <h2>
              Providers<span className="sp" />
              <button type="button" className="btn sm" onClick={() => setProv('new')}>
                Add provider
              </button>
            </h2>
            <div className="card">
              {!d.providers.length && <div className="empty">No provider yet, so people need a key of their own. Add one with its API key.</div>}
              {d.providers.map((p) => (
                <div key={p.id} className={p.enabled ? 'row' : 'row off'}>
                  <div className="rl">
                    <b>{p.name}</b>
                    <small>
                      {live(p)} {live(p) === 1 ? 'model' : 'models'}, {p.syncedAt && !p.syncError ? `read ${when(p.syncedAt)}` : p.baseUrl}
                    </small>
                    {p.syncError && <small className="warn">Its models couldn’t be read: {p.syncError}</small>}
                  </div>
                  <div className="rc">
                    <button type="button" className="btn sm" disabled={busy} onClick={() => (setBusy(true), void change(() => post(`/platform/providers/${p.id}/sync`, {}), `${p.name} is up to date`).finally(() => setBusy(false)))}>
                      Read again
                    </button>
                    <button type="button" className="btn sm" onClick={() => setProv(p)}>
                      Edit
                    </button>
                    <Switch
                      checked={p.enabled}
                      onChange={(enabled) => void change(() => put(`/platform/providers/${p.id}`, { name: p.name, baseUrl: p.baseUrl, apiStyle: p.apiStyle, authHeader: p.authHeader, enabled }), enabled ? `${p.name} is on` : `${p.name} is off, with its models`)}
                      label={`${p.name} is on`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
          <section className="blk">
            <h2>
              Used this month<small>What the providers charge you. Nobody is stopped at a limit for now.</small>
            </h2>
            <div className="card scrollx">
              {!d.usage.length ? <div className="empty">Nobody has used a model this month.</div> : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Plan</th>
                      <th className="num">People</th>
                      <th className="num">Requests</th>
                      <th className="num">Tokens</th>
                      <th className="num">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.usage.map((u) => (
                      <tr key={u.plan}>
                        <td>{PLAN[u.plan] ?? u.plan}</td>
                        <td className="num">{u.people.toLocaleString('en-US')}</td>
                        <td className="num">{u.requests.toLocaleString('en-US')}</td>
                        <td className="num">{u.tokens.toLocaleString('en-US')}</td>
                        <td className="num">{cost(u.costMicros)}</td>
                      </tr>
                    ))}
                    {d.usage.length > 1 && (
                      <tr>
                        <td><b>All</b></td>
                        <td />
                        <td className="num">{total('requests').toLocaleString('en-US')}</td>
                        <td />
                        <td className="num"><b>{cost(total('costMicros'))}</b></td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
              {total('unpriced') > 0 && (
                <div className="cfoot">
                  <small>{total('unpriced').toLocaleString('en-US')} requests went to models with no known price, so they aren’t in the cost. Give those models a price with Edit.</small>
                </div>
              )}
            </div>
          </section>
          <section className="blk">
            <h2>
              Models
              <span className="sp" />
              {d.models.length > 0 && <input className="inp find" type="search" placeholder="Find a model" aria-label="Find a model" value={find} onChange={(e) => (setFind(e.target.value), setPage(0))} />}
              <button type="button" className="btn sm" disabled={!d.providers.length} onClick={() => setModel('new')}>
                Add by name
              </button>
            </h2>
            <div className="card scrollx">
              {!hits.length ? <div className="empty">{find ? 'No model has that in its name.' : 'Models come with a provider.'}</div> : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Shown under</th>
                      <th className="num">Per million, in / out</th>
                      <th className="num">This month</th>
                      <th>On</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {sets.slice(page * SIZE, (page + 1) * SIZE).flat().map((m) => (
                      <tr key={m.id} className={m.enabled ? undefined : 'off'}>
                        <td className="model">
                          {(m.group?.place ?? 0) === 0 ? m.group?.name ?? m.name : <span className="muted">{m.group!.name}</span>} {isDefault(m) && m.group?.place === 0 && <Tag tone="blue">Default</Tag>} {ways(m) > 1 && m.group?.place === 0 && <Tag>Asked first</Tag>} {m.minPlan !== 'free' && <Tag>From {PLAN[m.minPlan]}</Tag>}
                          <small className="mono">
                            {from(m)}: {m.model}
                          </small>
                          {ways(m) > 1 && (m.preferred || m.group!.place > 0) && (
                            <button type="button" className="first" onClick={() => void change(() => put(`/platform/models/${m.id}/first`, { on: !m.preferred }), m.preferred ? `${m.group!.name}: the best price goes first again` : `${m.group!.name} goes to ${from(m)} first`)}>
                              {m.preferred ? 'Let the best price go first' : `Ask ${from(m)} first`}
                            </button>
                          )}
                          {tries[m.id] && <small className={tries[m.id]!.ok === false ? 'trysay bad' : 'trysay'}>{tries[m.id]!.say}</small>}
                        </td>
                        <td>
                          {m.group?.place === 0 && (
                            <select className="inp shelf" aria-label={`Where ${m.name} is shown`} value={m.tier ?? ''} onChange={(e) => void change(() => put(`/platform/models/${m.id}/tier`, { tier: e.target.value || null }), `${m.group!.name} moved`)}>
                              <option value="">Automatic{m.shelf && !m.tier ? ` (${SHELF[m.shelf]}` + (m.why ? ` · ${m.why}` : '') + ')' : ''}</option>
                              {Object.entries(SHELF).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="num">
                          {m.priceIn == null ? <span className="muted">Not known</span> : `$${m.priceIn} / $${m.priceOut}`}
                          {m.ownPrice && <small>set by you</small>}
                        </td>
                        <td className="num">
                          {cost(m.costMicros)}
                          <small>{m.requests.toLocaleString('en-US')} requests</small>
                        </td>
                        <td>
                          <Switch checked={m.enabled} onChange={(enabled) => void change(() => put(`/platform/models/${m.id}`, { ...m, enabled }), enabled ? `${m.name} is on` : `${m.name} is off`)} label={`${m.name} is on`} />
                        </td>
                        <td className="end">
                          <button type="button" className="btn sm" disabled={!m.enabled} onClick={() => void attempt(m)}>
                            Test
                          </button>
                          <button type="button" className="btn sm" onClick={() => setModel(m)}>
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <Pages page={page} size={SIZE} total={sets.length} onPage={setPage} />
            </div>
          </section>
        </>
      )}
      {prov && (
        <ProviderDialog
          key={prov === 'new' ? 'new' : prov.id}
          p={prov === 'new' ? null : prov}
          onClose={() => setProv(null)}
          onSaved={async (t) => (await fresh(), toast(t))}
          onRemove={(p) => (setProv(null), setGone({ path: `/platform/providers/${p.id}`, name: p.name, text: 'Its key and all its models are removed. Tasks using them stop with a message.' }))}
        />
      )}
      {model && d && (
        <ModelDialog
          key={model === 'new' ? 'new' : model.id}
          m={model === 'new' ? null : model}
          providers={d.providers}
          onClose={() => setModel(null)}
          onSaved={async (t) => (await fresh(), toast(t))}
          onRemove={(m) => (setModel(null), setGone({ path: `/platform/models/${m.id}`, name: m.name, text: 'People who chose it go back to the default model.' }))}
        />
      )}
      <Dialog
        open={!!gone}
        onClose={() => setGone(null)}
        title={`Remove ${gone?.name}?`}
        sub={gone?.text}
        actions={<Actions busy={busy} ok="Remove" red />}
        onSubmit={(v) => {
          if (v !== 'ok' || !gone) return
          setBusy(true)
          void change(() => drop(gone.path), `${gone.name} removed`).finally(() => (setBusy(false), setGone(null)))
          return false
        }}
      />
      {node}
    </>
  )
}

function ProviderDialog({ p, onClose, onSaved, onRemove }: { p: Provider | null; onClose: () => void; onSaved: (t: string) => Promise<void>; onRemove: (p: Provider) => void }) {
  const [f, setF] = useState({ name: p?.name ?? KNOWN[0]![0], baseUrl: p?.baseUrl ?? KNOWN[0]![1], apiStyle: p?.apiStyle ?? KNOWN[0]![2], authHeader: p?.authHeader ?? '', apiKey: '' })
  const set = (v: Partial<typeof f>) => setF((o) => ({ ...o, ...v }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // One we know needs only its key.
  const known = !p && KNOWN.some((k) => k[1] === f.baseUrl)
  const save = async () => {
    setBusy(true)
    setErr('')
    const body = { ...f, authHeader: f.authHeader || null, apiKey: f.apiKey || null }
    try {
      const r = p ? await put<Brought>(`/platform/providers/${p.id}`, body) : await post<Brought>('/platform/providers', body)
      const n = r.models
      await onSaved(r.why ? `${f.name} is saved, but its models couldn’t be read. ${r.why}` : n ? `${f.name}: everyone can use its ${n} ${n === 1 ? 'model' : 'models'} now` : 'Provider saved')
      onClose()
    } catch (e) {
      setErr(say(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={p ? `Edit ${p.name}` : 'Add provider'}
      sub={p ? undefined : 'The key is tried first. Then all its models are there for everyone, with the provider’s own prices.'}
      left={p && <button type="button" className="btn sm red" onClick={() => onRemove(p)}>Remove</button>}
      actions={<Actions busy={busy} ok={p ? 'Save' : 'Add provider'} />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        void save()
        return false
      }}
    >
      {!p && (
        <div className="fld">
          <label htmlFor="pv-known">Provider</label>
          <select
            id="pv-known"
            className="sel"
            value={KNOWN.findIndex((k) => k[1] === f.baseUrl)}
            onChange={(e) => {
              const k = KNOWN[Number(e.target.value)]
              set(k ? { name: k[0], baseUrl: k[1], apiStyle: k[2] } : { name: '', baseUrl: '' })
            }}
          >
            <option value={-1}>Another one</option>
            {KNOWN.map((k, i) => (
              <option key={k[0]} value={i}>
                {k[0]}
              </option>
            ))}
          </select>
        </div>
      )}
      {!known && (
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
        </>
      )}
      <div className="fld">
        <label htmlFor="pv-key">API key</label>
        <input id="pv-key" className="inp mono" type="password" autoComplete="off" required={!p} placeholder={p ? 'Leave empty to keep the saved key' : ''} value={f.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />
        <span className="hint">Stored encrypted, and never shown again.</span>
      </div>
      {!known && (
          <div className="fld">
            <label htmlFor="pv-head">Key header, if it isn’t Authorization</label>
            <input id="pv-head" className="inp mono" placeholder="Authorization" value={f.authHeader} onChange={(e) => set({ authHeader: e.target.value })} />
          </div>
      )}
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}

function ModelDialog({ m, providers, onClose, onSaved, onRemove }: { m: Model | null; providers: Provider[]; onClose: () => void; onSaved: (t: string) => Promise<void>; onRemove: (m: Model) => void }) {
  const [f, setF] = useState({
    providerId: m?.providerId ?? providers[0]!.id, model: m?.model ?? '', name: m?.name ?? '', description: m?.description ?? '', minPlan: m?.minPlan ?? ('free' as Model['minPlan']),
    priceIn: m?.priceIn != null ? String(m.priceIn) : '', priceOut: m?.priceOut != null ? String(m.priceOut) : '', priceCached: m?.priceCached != null ? String(m.priceCached) : '', contextTokens: m?.contextTokens ? String(m.contextTokens) : '', isDefault: m?.isDefault ?? false,
  })
  const set = (v: Partial<typeof f>) => setF((o) => ({ ...o, ...v }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const num = (v: string) => (v.trim() ? Number(v) : null)
  const save = async () => {
    setBusy(true)
    setErr('')
    const body = { ...f, priceIn: num(f.priceIn), priceOut: num(f.priceOut), priceCached: num(f.priceCached), contextTokens: num(f.contextTokens) }
    try {
      if (m) await put(`/platform/models/${m.id}`, body)
      else await post('/platform/models', body)
      await onSaved(m ? 'Model saved' : `${f.name} added. Press Test to see it answer.`)
      onClose()
    } catch (e) {
      setErr(say(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={m ? `Edit ${m.name}` : 'Add a model by name'}
      sub={m ? undefined : 'Only for one that the provider’s own list leaves out. The others are here already.'}
      left={m?.byHand && <button type="button" className="btn sm red" onClick={() => onRemove(m)}>Remove</button>}
      actions={<Actions busy={busy} ok={m ? 'Save' : 'Add model'} />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        void save()
        return false
      }}
    >
      <div className="grid2">
        <div className="fld">
          <label htmlFor="md-prov">Provider</label>
          <select id="md-prov" className="sel" value={f.providerId} onChange={(e) => set({ providerId: e.target.value })}>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="fld">
          <label htmlFor="md-model">The provider’s name for it</label>
          <input id="md-model" className="inp mono" required autoComplete="off" value={f.model} onChange={(e) => set({ model: e.target.value })} />
        </div>
      </div>
      <div className="grid2">
        <div className="fld">
          <label htmlFor="md-name">Name people see</label>
          <input id="md-name" className="inp" required maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div className="fld">
          <label htmlFor="md-plan">From plan</label>
          <select id="md-plan" className="sel" value={f.minPlan} onChange={(e) => set({ minPlan: e.target.value as 'free' })}>
            <option value="free">Free, so everyone</option>
            <option value="pro">Pro</option>
            <option value="team">Team</option>
          </select>
        </div>
      </div>
      <div className="fld">
        <label htmlFor="md-desc">In a few words</label>
        <input id="md-desc" className="inp" maxLength={140} placeholder="Fast, for everyday work" value={f.description} onChange={(e) => set({ description: e.target.value })} />
      </div>
      <div className="grid3">
        {([['priceIn', 'Input, $ per million'], ['priceOut', 'Output, $ per million'], ['priceCached', 'Cached input, $']] as const).map(([k, l]) => (
          <div key={k} className="fld">
            <label htmlFor={`md-${k}`}>{l}</label>
            <input id={`md-${k}`} className="inp" type="number" min={0} step="any" placeholder="The provider’s" value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />
          </div>
        ))}
      </div>
      <span className="hint muted">Leave prices empty to use what the provider charges.</span>
      <div className="grid2">
        <div className="fld">
          <label htmlFor="md-ctx">Context, tokens</label>
          <input id="md-ctx" className="inp" type="number" min={8000} placeholder="Known models: leave empty" value={f.contextTokens} onChange={(e) => set({ contextTokens: e.target.value })} />
        </div>
        <label className="radio" style={{ alignSelf: 'end' }}>
          <input type="checkbox" checked={f.isDefault} onChange={(e) => set({ isDefault: e.target.checked })} />
          <span>
            <b>Default model</b>
            <small>For people who haven’t chosen one.</small>
          </span>
        </label>
      </div>
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}
