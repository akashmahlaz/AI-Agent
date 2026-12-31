import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Dialog, Switch, Tag, useToast } from '@/app/ui-kit'
import { providersQuery } from '@/lib/queries'
import { api, cost, drop, PLAN, post, put, say, type ApiStyle, type Listed, type Model, type Models, type Provider } from './api'
import { ChooseModels } from './choose-models'
import { Actions, Failed, Head, Skeleton, useRead } from './bits'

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
const STYLE: Record<ApiStyle, string> = { openai: 'OpenAI chat completions', responses: 'OpenAI responses', anthropic: 'Anthropic messages' }

export function ModelsPage() {
  const q = useRead<Models>('/platform/models')
  const qc = useQueryClient()
  const [prov, setProv] = useState<Provider | 'new' | null>(null)
  const [model, setModel] = useState<Model | 'new' | null>(null)
  const [choose, setChoose] = useState<Provider | null>(null)
  const [gone, setGone] = useState<{ path: string; name: string; text: string } | null>(null)
  const [tries, setTries] = useState<Record<string, { ok?: boolean; say: string }>>({})
  const [busy, setBusy] = useState(false)
  const [node, toast] = useToast()
  const d = q.data
  /** What of a provider reaches people now. */
  const live = (p: Provider) => d?.models.filter((m) => m.providerId === p.id && m.enabled).length ?? 0
  const gets = (plan: Model['minPlan'][]) => d?.models.filter((m) => m.enabled && plan.includes(m.minPlan) && d.providers.some((p) => p.id === m.providerId && p.enabled && p.hasKey)).length ?? 0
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
      <Head title="lovecode models">Models people can use without a key of their own. You pay the provider; each plan includes an amount a month. People see the name you give a model, never the provider or the key.</Head>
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
              {!d.providers.length && <div className="empty">Add a provider with its API key, then choose which of its models people get.</div>}
              {d.providers.map((p) => (
                <div key={p.id} className={p.enabled ? 'row' : 'row off'}>
                  <div className="rl">
                    <b>{p.name}</b>
                    <small>
                      {p.baseUrl}, {STYLE[p.apiStyle]}
                    </small>
                    {p.enabled && !live(p) && <small className="warn">Nobody gets a model from it yet. Choose which ones people can use.</small>}
                  </div>
                  <div className="rc">
                    <button type="button" className={live(p) ? 'btn sm' : 'btn sm pri'} onClick={() => setChoose(p)}>
                      Choose models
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
              Models
              {d.models.length > 0 && (
                <small>
                  Free gets {gets(['free'])}, Pro {gets(['free', 'pro'])}, Team {gets(['free', 'pro', 'team'])}
                </small>
              )}
              <span className="sp" />
              <button type="button" className="btn sm" disabled={!d.providers.length} onClick={() => setModel('new')}>
                Add model
              </button>
            </h2>
            <div className="card scrollx">
              {!d.models.length ? <div className="empty">No models yet. Until you add one, people need their own key.</div> : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>From plan</th>
                      <th className="num">Per million, in / out</th>
                      <th className="num">This month</th>
                      <th>On</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {d.models.map((m) => (
                      <tr key={m.id} className={m.enabled ? undefined : 'off'}>
                        <td>
                          {m.name} {m.isDefault && <Tag tone="blue">Default</Tag>}
                          <small className="mono">
                            {d.providers.find((p) => p.id === m.providerId)?.name}: {m.model}
                          </small>
                          {tries[m.id] && <small className={tries[m.id]!.ok === false ? 'trysay bad' : 'trysay'}>{tries[m.id]!.say}</small>}
                        </td>
                        <td>{PLAN[m.minPlan]}</td>
                        <td className="num">
                          ${m.priceIn} / ${m.priceOut}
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
            </div>
          </section>
          <Allowance key={JSON.stringify(d.allowance)} now={d.allowance} save={(v) => change(() => put('/platform/allowance', v), 'Saved')} />
        </>
      )}
      {prov && (
        <ProviderDialog
          key={prov === 'new' ? 'new' : prov.id}
          p={prov === 'new' ? null : prov}
          onClose={() => setProv(null)}
          onSaved={async (t, id) => {
            await fresh()
            toast(t)
            // A key alone gives nobody anything: its models come next.
            const made = id && qc.getQueryData<Models>(['platform', '/platform/models'])?.providers.find((p) => p.id === id)
            if (made) setChoose(made)
          }}
          onRemove={(p) => (setProv(null), setGone({ path: `/platform/providers/${p.id}`, name: p.name, text: 'Its key and all its models are removed. Tasks using them stop with a message.' }))}
        />
      )}
      {choose && d && <ChooseModels key={choose.id} p={choose} have={d.models} first={!d.models.length} onClose={() => setChoose(null)} onSaved={async (t) => (await fresh(), toast(t))} />}
      {model && d && (
        <ModelDialog
          key={model === 'new' ? 'new' : model.id}
          m={model === 'new' ? null : model}
          providers={d.providers}
          first={!d.models.length}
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

function Allowance({ now, save }: { now: Models['allowance']; save: (v: Models['allowance']) => Promise<void> }) {
  const [v, setV] = useState({ free: String(now.free / 100), pro: String(now.pro / 100), team: String(now.team / 100), trial: String(now.trial / 100) })
  const [busy, setBusy] = useState(false)
  const cents = (s: string) => Math.round(Number(s) * 100)
  const next = { free: cents(v.free), pro: cents(v.pro), team: cents(v.team), trial: cents(v.trial) }
  const ok = Object.values(next).every((c) => Number.isFinite(c) && c >= 0)
  const same = next.free === now.free && next.pro === now.pro && next.team === now.team && next.trial === now.trial
  return (
    <section className="blk">
      <h2>
        Included each month<small>What you spend at most on one person, by the prices above</small>
      </h2>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault()
          setBusy(true)
          void save(next).finally(() => setBusy(false))
        }}
      >
        <div className="row grid2">
          {([['free', 'Free, dollars'], ['pro', 'Pro, dollars'], ['team', 'Team, dollars per member'], ['trial', 'Team trial, dollars for all of it']] as const).map(([k, l]) => (
            <div key={k} className="fld">
              <label htmlFor={`al-${k}`}>{l}</label>
              <input id={`al-${k}`} className="inp" type="number" min={0} max={10000} step="0.01" required value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
            </div>
          ))}
        </div>
        <div className="cfoot">
          <small>Free and the trial count once per person, however many workspaces they make. When it is used up, people can wait for the next month, use their own key or move to a bigger plan.</small>
          <button className="btn sm pri" disabled={!ok || same || busy}>
            Save
          </button>
        </div>
      </form>
    </section>
  )
}

function ProviderDialog({ p, onClose, onSaved, onRemove }: { p: Provider | null; onClose: () => void; onSaved: (t: string, id?: string) => Promise<void>; onRemove: (p: Provider) => void }) {
  const [f, setF] = useState({ name: p?.name ?? '', baseUrl: p?.baseUrl ?? '', apiStyle: p?.apiStyle ?? ('openai' as ApiStyle), authHeader: p?.authHeader ?? '', apiKey: '' })
  const set = (v: Partial<typeof f>) => setF((o) => ({ ...o, ...v }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    setBusy(true)
    setErr('')
    const body = { ...f, authHeader: f.authHeader || null, apiKey: f.apiKey || null }
    try {
      const made = p ? (await put(`/platform/providers/${p.id}`, body), undefined) : (await post<{ id: string }>('/platform/providers', body)).id
      onClose()
      await onSaved(p ? 'Provider saved' : `${f.name} added. Now choose its models.`, made)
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
        <label htmlFor="pv-key">API key</label>
        <input id="pv-key" className="inp mono" type="password" autoComplete="off" required={!p} placeholder={p ? 'Leave empty to keep the saved key' : ''} value={f.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />
        <span className="hint">Stored encrypted, and never shown again.</span>
      </div>
      <div className="fld">
        <label htmlFor="pv-head">Key header, if it isn’t Authorization</label>
        <input id="pv-head" className="inp mono" placeholder="Authorization" value={f.authHeader} onChange={(e) => set({ authHeader: e.target.value })} />
      </div>
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}

function ModelDialog({ m, providers, first, onClose, onSaved, onRemove }: { m: Model | null; providers: Provider[]; first: boolean; onClose: () => void; onSaved: (t: string) => Promise<void>; onRemove: (m: Model) => void }) {
  const [f, setF] = useState({
    providerId: m?.providerId ?? providers[0]!.id, model: m?.model ?? '', name: m?.name ?? '', description: m?.description ?? '', minPlan: m?.minPlan ?? ('free' as Model['minPlan']),
    priceIn: m ? String(m.priceIn) : '', priceOut: m ? String(m.priceOut) : '', priceCached: m?.priceCached != null ? String(m.priceCached) : '', contextTokens: m?.contextTokens ? String(m.contextTokens) : '', isDefault: m?.isDefault ?? first,
    unmetered: !!m && !m.priceIn && !m.priceOut,
  })
  const set = (v: Partial<typeof f>) => setF((o) => ({ ...o, ...v }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [picking, setPicking] = useState(!m)
  const list = useQuery({ queryKey: ['platform-list', f.providerId], queryFn: () => api<{ models: Listed[] }>(`/platform/providers/${f.providerId}/list`).then((r) => r.models), retry: false, staleTime: 5 * 60_000 })
  const find = f.model.trim().toLowerCase()
  const hits = (list.data ?? []).filter((x) => x.id.toLowerCase().includes(find)).slice(0, 100)
  const num = (v: string) => (v.trim() ? Number(v) : null)
  const pick = (x: Listed) => {
    setPicking(false)
    set({
      model: x.id, name: f.name || (x.name ?? x.id).replace(/^.*[:/]\s*/, ''),
      ...(x.priceIn != null ? { priceIn: String(x.priceIn) } : {}), ...(x.priceOut != null ? { priceOut: String(x.priceOut) } : {}), ...(x.priceCached != null ? { priceCached: String(x.priceCached) } : {}), ...(x.context ? { contextTokens: String(x.context) } : {}),
    })
  }
  const free = !!f.priceIn.trim() && !!f.priceOut.trim() && !Number(f.priceIn) && !Number(f.priceOut)
  const save = async () => {
    setBusy(true)
    setErr('')
    const body = { ...f, unmetered: free && f.unmetered, priceIn: Number(f.priceIn), priceOut: Number(f.priceOut), priceCached: num(f.priceCached), contextTokens: num(f.contextTokens) }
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
      title={m ? `Edit ${m.name}` : 'Add model'}
      left={m && <button type="button" className="btn sm red" onClick={() => onRemove(m)}>Remove</button>}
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
          <input id="md-model" className="inp mono" required autoComplete="off" placeholder="Type to search" value={f.model} onFocus={() => setPicking(true)} onChange={(e) => (setPicking(true), set({ model: e.target.value }))} />
        </div>
      </div>
      {list.isError && <span className="hint muted">{say(list.error)} You can still type the name yourself.</span>}
      {picking && list.isLoading && <span className="hint muted">Reading the provider’s models…</span>}
      {picking && hits.length > 0 && !(hits.length === 1 && hits[0]!.id === f.model) && (
        <div className="models" role="listbox" aria-label="The provider’s models">
          {hits.map((x) => (
            <button key={x.id} type="button" role="option" aria-selected={x.id === f.model} onClick={() => pick(x)}>
              <span className="mono">{x.id}</span>
              {x.priceIn != null && (
                <small>
                  ${x.priceIn} / ${x.priceOut}
                </small>
              )}
            </button>
          ))}
        </div>
      )}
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
        {([['priceIn', 'Input, $ per million', true], ['priceOut', 'Output, $ per million', true], ['priceCached', 'Cached input, $', false]] as const).map(([k, l, need]) => (
          <div key={k} className="fld">
            <label htmlFor={`md-${k}`}>{l}</label>
            <input id={`md-${k}`} className="inp" type="number" min={0} step="any" required={need} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />
          </div>
        ))}
      </div>
      {free && (
        <label className="radio">
          <input type="checkbox" checked={f.unmetered} onChange={(e) => set({ unmetered: e.target.checked })} />
          <span>
            <b>No limit on this model</b>
            <small>At $0 nothing counts against a plan’s allowance, so people can use it without end.</small>
          </span>
        </label>
      )}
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
