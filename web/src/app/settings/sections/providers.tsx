// Model providers: what lovecode offers, the map from each agent to its
// provider, and the person's own keys: connected, changed and removed, one or
// all of them. The form is in provider-form.tsx.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { apiFetch } from '@/lib/api'
import { baseModel, providersQuery, type ProvidersResponse } from '@/lib/queries'
import { Link } from '@tanstack/react-router'
import { providerCatalog, type ProviderMeta } from '@/components/settings/provider-catalog'
import s from '../settings.module.css'
import { cx, Sec, useStore } from '../store'
import { useLiveModels } from '@/app/org/use-live-models'
import { ProviderForm, type Sent } from './provider-form'
import { ProviderMark, RoutingMap } from './routing-map'

/** How many of lovecode's models show before a search. */
const MANY = 8

export interface Profile {
  profileId: string
  provider: string
  tokenRef?: string
  baseUrl?: string | null
  models: string[]
  defaultModel: string | null
  updatedAt: string
  /** A custom one: how it speaks, and its model for each effort. */
  apiStyle?: 'openai' | 'anthropic' | null
  authHeader?: string | null
  tierModels?: { fast?: string | null; deep?: string | null } | null
}
export interface ProviderState {
  lovecode?: ProvidersResponse['lovecode']
  providers?: ProviderMeta[]
  profiles: Profile[]
  defaultModel: string
}
export interface Row {
  id: string
  name: string
  desc: string
  meta?: ProviderMeta
  profile?: Profile
}

/** POST /providers, with the server's message as the error. */
export async function providerPost<T>(body: unknown): Promise<T> {
  const res = await apiFetch('/providers', { method: 'POST', body: JSON.stringify(body) })
  const data = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string }
  if (!res.ok) throw new Error(data.message || data.error || 'The provider did not answer')
  return data
}

const shortDate = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(iso))
const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

export function Providers() {
  const store = useStore()
  const client = useQueryClient()
  const { data, error } = useQuery(providersQuery)
  const state = data as ProviderState | undefined
  /** The form that is open: for a new one, or to change one's key. */
  const [form, setForm] = useState<Row | 'new' | null>(null)
  useLiveModels()

  // The catalog, then any custom endpoints the server has keys for.
  const rows = useMemo<Row[]>(() => {
    const profiles = state?.profiles ?? []
    const byId = new Map(profiles.map((p) => [p.provider, p]))
    const catalog = state?.providers?.length ? state.providers : providerCatalog
    const list: Row[] = catalog.map((m) => ({ id: m.id, name: m.name, desc: m.shortDescription, meta: m, profile: byId.get(m.id) }))
    for (const p of profiles)
      if (!catalog.some((m) => m.id === p.provider))
        list.push({ id: p.provider, name: p.provider.replace(/^custom-/, '').replace(/-/g, ' '), desc: p.baseUrl ? new URL(p.baseUrl).host : 'Custom endpoint', profile: p })
    // Connected providers lead the list, as in the design.
    return [...list.filter((r) => r.profile), ...list.filter((r) => !r.profile)]
  }, [state])
  const connected = rows.filter((r) => r.profile)
  const defaultModel = state?.defaultModel ?? ''
  const ours = state?.lovecode?.models ?? []
  const [seek, setSeek] = useState('')
  const sought = seek.trim().toLowerCase()
  const fits = ours.filter((m) => `${m.name} ${m.id} ${m.description}`.toLowerCase().includes(sought)).sort((a, b) => Number(b.id === defaultModel) - Number(a.id === defaultModel))
  const open = ours.filter((m) => !m.locked).map((m) => m.id.slice('lovecode/'.length))
  // lovecode's own models are one more place to think with.
  const routes: Row[] = open.length
    ? [{ id: 'lovecode', name: 'lovecode models', desc: '', profile: { profileId: 'lovecode', provider: 'lovecode', models: open, defaultModel: state?.lovecode?.defaultModel ?? null, updatedAt: '' } }, ...connected]
    : connected

  const setCache = (fn: (old: ProviderState) => ProviderState) =>
    client.setQueryData<ProviderState>(providersQuery.queryKey, (old) => fn(old ?? { profiles: [], defaultModel: '' }))
  const refresh = () => client.invalidateQueries({ queryKey: providersQuery.queryKey })

  const connect = async (row: Row, v: Sent) => {
    const res = await providerPost<{ profile: Profile; models?: { id?: string }[]; defaultModel?: string }>({ provider: row.id, ...v })
    const models = (res.models ?? []).map((m) => m.id).filter((x): x is string => Boolean(x))
    setCache((old) => ({
      ...old,
      profiles: [...old.profiles.filter((p) => p.provider !== row.id), { ...res.profile, models }],
      defaultModel: old.profiles.length ? old.defaultModel : (res.defaultModel ?? old.defaultModel),
    }))
    void refresh()
  }

  const moves = open.length ? 'Tasks go on with another provider of yours, or with lovecode’s own models.' : 'Without any provider, no task can start until you add one.'
  const sure = (title: string, text: string, ok: string) =>
    store.dialog({ title, text, actions: [['Cancel', 'cancel'], [ok, 'ok', 'redfill']] }).then((r) => r === 'ok')

  const disconnect = async (row: Row) => {
    if (!(await sure(`Disconnect ${row.name}?`, `Its key is deleted. ${connected.length > 1 && !open.length ? 'Tasks go on with another provider of yours.' : moves}`, 'Disconnect'))) return
    const profileId = row.profile?.profileId ?? `${row.id}:api_key`
    const res = await apiFetch(`/providers/${encodeURIComponent(row.id)}/profiles/${encodeURIComponent(profileId)}`, { method: 'DELETE' })
    if (!res.ok) return store.toast(`Could not disconnect ${row.name}`)
    setCache((old) => ({
      ...old,
      profiles: old.profiles.filter((p) => p.provider !== row.id),
      defaultModel: old.defaultModel.startsWith(`${row.id}/`) ? '' : old.defaultModel,
    }))
    void refresh()
    store.toast(`${row.name} disconnected`)
  }

  const disconnectAll = async () => {
    if (!(await sure(`Disconnect all ${connected.length} providers?`, `${connected.map((r) => r.name).join(', ')}: their keys are deleted. ${open.length ? 'Tasks go on with lovecode’s own models.' : moves}`, 'Disconnect all'))) return
    const res = await apiFetch('/providers', { method: 'DELETE' })
    if (!res.ok) return store.toast('Could not disconnect them. Try again.')
    setCache((old) => ({ ...old, profiles: [], defaultModel: old.defaultModel.startsWith('lovecode/') ? old.defaultModel : '' }))
    void refresh()
    store.toast('Every provider is disconnected')
  }

  const setDefault = async (spec: string) => {
    await providerPost({ action: 'set-default', model: spec })
    setCache((old) => ({ ...old, defaultModel: spec }))
  }

  return (
    <Sec id="providers" desc="Use the models lovecode includes, or bring your own keys. With your own key you pay the provider directly, with no markup from us.">
      {ours.length > 0 && (
        <div className={s.blk}>
          <h2>
            lovecode models<span className={s.sp} />
            {ours.length > MANY && <input className={cx(s.inp, s.findp)} type="search" placeholder={`Find one of ${ours.length}`} aria-label="Find a lovecode model" style={{ height: 34 }} value={seek} onChange={(e) => setSeek(e.target.value)} />}
          </h2>
          <div className={s.card}>
            {!fits.length && <div className={s.empty}>No model has that in its name.</div>}
            {fits.slice(0, MANY).map((m) => (
              <div key={m.id} className={s.row}>
                <div className={s.rl}>
                  <b>{m.name}</b>
                  {m.description && <small>{m.description}</small>}
                </div>
                <div className={s.rc}>
                  {m.locked ? (
                    <Link className={cx(s.btn, s.sm)} to="/settings" search={{ section: 'billing' }}>
                      Needs {m.minPlan === 'team' ? 'Team' : 'Pro'}
                    </Link>
                  ) : baseModel(defaultModel) === m.id ? (
                    <span className={cx(s.tag, s.ok)}>
                      <i />
                      Default
                    </span>
                  ) : (
                    <button type="button" className={cx(s.btn, s.sm)} onClick={() => void setDefault(m.id).then(() => store.toast(`New tasks use ${m.name}`), (e: unknown) => store.toast(errText(e)))}>
                      Make default
                    </button>
                  )}
                </div>
              </div>
            ))}
            <div className={s.cfoot}>
              <small>
                No key needed: they use your credits. {state?.lovecode?.limited && `${state.lovecode.usedPercent ?? 0}% of them are used.`}
                {fits.length > MANY && ` ${fits.length - MANY} more models: type a name to find one.`}
              </small>
            </div>
          </div>
        </div>
      )}
      <RoutingMap connected={routes} defaultModel={defaultModel} setDefault={setDefault} />
      <div className={s.blk}>
        <h2>
          Your providers{connected.length > 0 && <small>{connected.length} connected</small>}
          <span className={s.sp} />
          {connected.length > 1 && (
            <button type="button" className={cx(s.btn, s.sm, s.red)} onClick={() => void disconnectAll()}>
              Disconnect all
            </button>
          )}
          <button type="button" className={cx(s.btn, s.sm, s.pri)} style={{ marginLeft: 8 }} onClick={() => setForm('new')}>
            Add a provider
          </button>
        </h2>
        <div className={s.card}>
          {error && <div className={s.empty}>Providers are unavailable: {error.message}</div>}
          {!error && !connected.length && <div className={s.empty}>{open.length ? 'No key of your own. lovecode’s models work without one.' : 'Nothing connected yet. Add a provider with its key to start tasks.'}</div>}
          {connected.map((row) => {
            const p = row.profile!
            const at = defaultModel.split('/').slice(1).join('/')
            const isDefault = defaultModel.split('/')[0] === row.id
            return (
              <div key={row.id} className={s.row}>
                <ProviderMark id={row.id} name={row.name} />
                <div className={s.rl}>
                  <b>{row.name}</b>
                  <small>
                    {p.models.length ? `${p.models.length} model${p.models.length === 1 ? '' : 's'}, key` : 'Key'} saved {shortDate(p.updatedAt)}
                    {!row.meta && p.baseUrl ? `, ${row.desc}` : ''}
                  </small>
                </div>
                <div className={s.rc}>
                  {p.models.length > 0 && (
                    <select
                      className={s.sel}
                      style={{ height: 32, width: 'auto', maxWidth: 210 }}
                      aria-label={`Default model from ${row.name}`}
                      value={isDefault ? at : ''}
                      onChange={(e) => {
                        const spec = `${row.id}/${e.target.value}`
                        void setDefault(spec).then(() => store.toast(`New tasks use ${e.target.value}`), (x: unknown) => store.toast(errText(x)))
                      }}
                    >
                      {!isDefault && <option value="">Use for new tasks</option>}
                      {isDefault && !p.models.includes(at) && <option>{at}</option>}
                      {p.models.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  )}
                  <button type="button" className={cx(s.btn, s.sm)} onClick={() => setForm(row)}>
                    Change key
                  </button>
                  <button type="button" className={cx(s.btn, s.sm, s.red)} onClick={() => void disconnect(row)}>
                    Disconnect
                  </button>
                </div>
              </div>
            )
          })}
        </div>
        <p className={s.note}>Keys are encrypted at rest and only decrypted inside the gateway for the length of a call. They are never shown again after you save them.</p>
      </div>
      {form && (
        <ProviderForm
          rows={rows}
          row={form === 'new' ? undefined : form}
          onClose={() => setForm(null)}
          onConnect={async (row, v) => {
            await connect(row, v)
            store.toast(form === 'new' ? `${row.name} connected. You can use it now.` : `${row.name} has the new key`)
          }}
        />
      )}
    </Sec>
  )
}
