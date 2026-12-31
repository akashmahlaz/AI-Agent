// Model providers: the map from each agent to its provider, the
// provider list where real keys are connected, tested and removed, and a
// custom endpoint (OpenAI- or Anthropic-compatible, any key header, a model
// per effort tier). Uses the same /providers API as before.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type FormEvent } from 'react'
import { apiFetch } from '@/lib/api'
import { baseModel, providersQuery, type ProvidersResponse } from '@/lib/queries'
import { Link } from '@tanstack/react-router'
import { providerCatalog, type ProviderMeta } from '@/components/settings/provider-catalog'
import s from '../settings.module.css'
import { cx, Sec, useStore } from '../store'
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
  const [find, setFind] = useState('')
  const [openForm, setOpenForm] = useState<string | null>(null)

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
  const defaultProvider = defaultModel.split('/')[0] ?? ''

  const setCache = (fn: (old: ProviderState) => ProviderState) =>
    client.setQueryData<ProviderState>(providersQuery.queryKey, (old) => fn(old ?? { profiles: [], defaultModel: '' }))
  const refresh = () => client.invalidateQueries({ queryKey: providersQuery.queryKey })

  const connect = async (row: Row, apiKey: string, baseUrl: string, model?: string, extra?: CustomExtra | CloudExtra) => {
    const res = await providerPost<{ profile: Profile; models?: { id?: string }[]; defaultModel?: string }>({
      provider: row.id,
      apiKey,
      baseUrl: baseUrl || undefined,
      model,
      ...extra,
    })
    const models = (res.models ?? []).map((m) => m.id).filter((x): x is string => Boolean(x))
    setCache((old) => ({
      ...old,
      profiles: [...old.profiles.filter((p) => p.provider !== row.id), { ...res.profile, models }],
      defaultModel: old.profiles.length ? old.defaultModel : (res.defaultModel ?? old.defaultModel),
    }))
    void refresh()
  }

  const disconnect = async (row: Row) => {
    if (connected.length <= 1 && !open.length) return store.toast('Keep at least one provider connected')
    const r = await store.dialog({
      title: `Disconnect ${row.name}?`,
      text: open.length ? 'Its key is deleted. Anything using it moves to another provider or to lovecode’s own models.' : 'Its key is deleted. Anything using it moves to your first connected provider.',
      actions: [
        ['Cancel', 'cancel'],
        ['Disconnect', 'ok', 'redfill'],
      ],
    })
    if (r !== 'ok') return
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

  const setDefault = async (spec: string) => {
    await providerPost({ action: 'set-default', model: spec })
    setCache((old) => ({ ...old, defaultModel: spec }))
  }

  const q = find.trim().toLowerCase()
  const shown = rows.filter((r) => r.name.toLowerCase().includes(q))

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
                  {m.providers?.length ? <small>From {m.providers.map((p) => p.name).join(', ')}</small> : m.description && <small>{m.description}</small>}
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
                No key needed. {state?.lovecode?.limited ? `${state.lovecode.usedPercent ?? 0}% of this month’s use is gone.` : `You used $${((state?.lovecode?.usedMicros ?? 0) / 1e6).toFixed(2)} this month, and there is no limit for now.`}
                {fits.length > MANY && ` ${fits.length - MANY} more models: type a name to find one.`}
              </small>
            </div>
          </div>
        </div>
      )}
      <RoutingMap connected={routes} defaultModel={defaultModel} setDefault={setDefault} />
      <div className={s.blk}>
        <h2>
          Providers<span className={s.sp} />
          <input className={cx(s.inp, s.findp)} placeholder="Find a provider" aria-label="Find a provider" style={{ height: 34 }} value={find} onChange={(e) => setFind(e.target.value)} />
          <button
            type="button"
            className={s.btn}
            style={{ marginLeft: 8 }}
            onClick={() => {
              document.getElementById('cName')?.closest('form')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              document.getElementById('cName')?.focus({ preventScroll: true })
            }}
          >
            + Add a custom provider
          </button>
        </h2>
        <div className={cx(s.card, s.plist)}>
          {error && <div className={s.empty}>Providers are unavailable: {error.message}</div>}
          {shown.map((row) => (
            <ProviderRow
              key={row.id}
              row={row}
              open={openForm === row.id}
              isDefault={defaultProvider === row.id}
              defaultModel={defaultModel}
              onOpen={() => setOpenForm(row.id)}
              onCancel={() => setOpenForm(null)}
              onConnect={async (key, url, extra) => {
                await connect(row, key, url, undefined, extra)
                setOpenForm(null)
                store.toast(`${row.name} connected. You can use it now.`)
              }}
              onDisconnect={() => void disconnect(row)}
              onDefault={(spec) =>
                setDefault(spec).then(
                  () => store.toast(`Default model set to ${spec}`),
                  (e: unknown) => store.toast(errText(e)),
                )
              }
            />
          ))}
          {!shown.length && <div className={s.empty}>No provider matches. Add it as a custom provider below.</div>}
        </div>
        <p className={s.note}>Keys are encrypted at rest and only decrypted inside the gateway for the length of a call. They are never shown again after you save them.</p>
      </div>
      <CustomProvider onAdd={connect} />
    </Sec>
  )
}

function ProviderRow({
  row,
  open,
  isDefault,
  defaultModel,
  onOpen,
  onCancel,
  onConnect,
  onDisconnect,
  onDefault,
}: {
  row: Row
  open: boolean
  isDefault: boolean
  defaultModel: string
  onOpen: () => void
  onCancel: () => void
  onConnect: (key: string, url: string, extra?: CloudExtra) => Promise<void>
  onDisconnect: () => void
  onDefault: (spec: string) => void
}) {
  const p = row.profile
  const models = p?.models.length ? p.models : (row.meta?.models ?? [])
  return (
    <div className={s.row}>
      <ProviderMark id={row.id} name={row.name} />
      <div className={s.rl}>
        <b>{row.name}</b>
        <small>
          {p ? `Key saved · added ${shortDate(p.updatedAt)}${p.models.length ? ` · ${p.models.length} model${p.models.length === 1 ? '' : 's'}` : ''}` : row.desc}
        </small>
        {p && isDefault && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 13, color: 'var(--soft)' }}>
            Default model
            <select className={s.sel} style={{ height: 30, width: 'auto', maxWidth: 260 }} value={defaultModel.split('/').slice(1).join('/')} onChange={(e) => onDefault(`${row.id}/${e.target.value}`)}>
              {!models.includes(defaultModel.split('/').slice(1).join('/')) && <option>{defaultModel.split('/').slice(1).join('/')}</option>}
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
        )}
        {open && (CLOUD.has(row.id) ? <CloudForm row={row} onConnect={onConnect} /> : <ConnectForm row={row} onConnect={onConnect} />)}
      </div>
      <div className={s.rc}>
        {p ? (
          <>
            <span className={cx(s.tag, s.ok)}>
              <i />
              Connected
            </span>
            <button type="button" className={cx(s.btn, s.sm)} onClick={onDisconnect}>
              Disconnect
            </button>
          </>
        ) : open ? (
          <button type="button" className={cx(s.btn, s.sm)} onClick={onCancel}>
            Cancel
          </button>
        ) : (
          <button type="button" className={cx(s.btn, s.sm)} onClick={onOpen}>
            Connect
          </button>
        )}
      </div>
    </div>
  )
}

/** The key, and the endpoint if it is not the provider's own. The server checks the key by listing models. */
function ConnectForm({ row, onConnect }: { row: Row; onConnect: (key: string, url: string) => Promise<void> }) {
  const [key, setKey] = useState('')
  const [url, setUrl] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    const k = key.trim()
    if (k.length < 8 || /\s/.test(k)) return setErr('That key looks too short. Paste the whole key, with no spaces.')
    if (url.trim() && !/^https:\/\/\S+$/.test(url.trim())) return setErr('Use an https address.')
    setErr(null)
    setBusy(true)
    try {
      await onConnect(k, url.trim())
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }
  return (
    <div className={cx(s.pform, s.wide)}>
      <input
        className={cx(s.inp, 'mono', err && s.bad)}
        type="password"
        placeholder={`Paste your ${row.name} API key`}
        aria-label={`${row.name} API key`}
        autoComplete="off"
        autoFocus
        value={key}
        onChange={(e) => setKey(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && void save()}
      />
      <input
        className={cx(s.inp, 'mono')}
        placeholder={row.meta?.defaultBaseUrl ?? 'Base URL (optional)'}
        aria-label="Base URL, optional"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <button type="button" className={cx(s.btn, s.pri, s.sm)} style={{ height: 34 }} disabled={busy} onClick={() => void save()}>
        {busy ? (
          <>
            <span className={s.spin} />
            Checking
          </>
        ) : (
          'Save key'
        )}
      </button>
      {err && <span className={s.err}>{err}</span>}
    </div>
  )
}

/** What a cloud provider's connection sends instead of a plain key. */
interface CloudExtra {
  projectId?: string
  serviceAccount?: string
  roleArn?: string
  region?: string
}
const CLOUD = new Set(['azure', 'vertex', 'bedrock'])
const REGIONS = ['ap-south-1', 'eu-central-1', 'us-east-1']

/**
 * The design's forms for the cloud providers: Azure takes the resource
 * endpoint and its key; Bedrock a role this server assumes and its region;
 * Vertex the project and the service account this server acts as. The
 * server checks each by listing the models it can reach.
 */
function CloudForm({ row, onConnect }: { row: Row; onConnect: (key: string, url: string, extra?: CloudExtra) => Promise<void> }) {
  const [a, setA] = useState('')
  const [b, setB] = useState(row.id === 'bedrock' ? REGIONS[0]! : '')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    const x = a.trim()
    const y = b.trim()
    const bad =
      row.id === 'azure'
        ? !/^https:\/\/\S+$/.test(x)
          ? 'Paste the resource endpoint, like https://your-resource.openai.azure.com'
          : y.length < 16
            ? "Paste the resource's key."
            : null
        : row.id === 'bedrock'
          ? !/^arn:aws[a-z-]*:iam::\d{12}:role\/\S+$/.test(x)
            ? 'Paste the role ARN, like arn:aws:iam::123456789012:role/agents'
            : null
          : !x
            ? 'Paste the project ID.'
            : !/@.+\.iam\.gserviceaccount\.com$/.test(y)
              ? 'Paste the service account email.'
              : null
    if (bad) return setErr(bad)
    setErr(null)
    setBusy(true)
    try {
      if (row.id === 'azure') await onConnect(y, x)
      else if (row.id === 'bedrock') await onConnect('', '', { roleArn: x, region: y })
      else await onConnect('', '', { projectId: x, serviceAccount: y })
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }
  const enter = (e: { key: string }) => e.key === 'Enter' && void save()
  return (
    <div className={cx(s.pform, s.wide)}>
      {row.id === 'azure' ? (
        <>
          <input className={cx(s.inp, 'mono', err && s.bad)} placeholder="https://your-resource.openai.azure.com" aria-label="Endpoint" autoFocus value={a} onChange={(e) => setA(e.target.value)} onKeyDown={enter} />
          <input className={cx(s.inp, 'mono')} type="password" placeholder="API key" aria-label="API key" autoComplete="off" value={b} onChange={(e) => setB(e.target.value)} onKeyDown={enter} />
        </>
      ) : row.id === 'bedrock' ? (
        <>
          <input className={cx(s.inp, 'mono', err && s.bad)} placeholder="arn:aws:iam::123456789012:role/agents" aria-label="Role ARN" autoFocus value={a} onChange={(e) => setA(e.target.value)} onKeyDown={enter} />
          <select className={s.sel} style={{ height: 34 }} aria-label="Region" value={b} onChange={(e) => setB(e.target.value)}>
            {REGIONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </>
      ) : (
        <>
          <input className={cx(s.inp, 'mono', err && s.bad)} placeholder="Project ID" aria-label="Project ID" autoFocus value={a} onChange={(e) => setA(e.target.value)} onKeyDown={enter} />
          <input className={cx(s.inp, 'mono')} placeholder="Service account email" aria-label="Service account email" value={b} onChange={(e) => setB(e.target.value)} onKeyDown={enter} />
        </>
      )}
      <button type="button" className={cx(s.btn, s.pri, s.sm)} style={{ height: 34 }} disabled={busy} onClick={() => void save()}>
        {busy ? (
          <>
            <span className={s.spin} />
            Checking
          </>
        ) : (
          'Save'
        )}
      </button>
      {err && <span className={s.err}>{err}</span>}
    </div>
  )
}

/** Any OpenAI-compatible endpoint, saved as its own provider. */
/** What a custom provider adds: its API style, its key's header and a model per tier. */
interface CustomExtra {
  apiStyle: 'openai' | 'anthropic'
  authHeader: string
  fastModel?: string
  deepModel?: string
}

function CustomProvider({ onAdd }: { onAdd: (row: Row, key: string, url: string, model?: string, extra?: CustomExtra) => Promise<void> }) {
  const store = useStore()
  const empty = { name: '', style: 'OpenAI-compatible chat', url: '', header: 'Authorization', key: '', fast: '', deep: '' }
  const [f, setF] = useState(empty)
  const [bad, setBad] = useState<Record<string, boolean>>({})
  const [state, setState] = useState('We send one short test request before saving.')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const b = {
      name: !f.name.trim(),
      style: false,
      url: !/^https:\/\/[^\s/]+\.[^\s]+$/.test(f.url.trim()),
      header: !/^[A-Za-z0-9-]{1,64}$/.test(f.header.trim()),
      key: f.key.trim().length < 16,
      deep: !f.fast.trim() && !f.deep.trim(),
    }
    setBad(b)
    if (Object.values(b).some(Boolean)) return
    const host = new URL(f.url.trim()).host
    const id = 'custom-' + f.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    setBusy(true)
    setState('Calling ' + host + '…')
    const t0 = performance.now()
    try {
      await onAdd({ id, name: f.name.trim(), desc: host }, f.key.trim(), f.url.trim(), `${id}/${f.deep.trim() || f.fast.trim()}`, {
        apiStyle: f.style === 'Anthropic-compatible messages' ? 'anthropic' : 'openai',
        authHeader: f.header.trim(),
        fastModel: f.fast.trim() || undefined,
        deepModel: f.deep.trim() || undefined,
      })
      setF(empty)
      setState(`Added. It answered in ${Math.round(performance.now() - t0)} ms.`)
      store.toast('Custom provider added')
    } catch (err) {
      setState(errText(err))
    } finally {
      setBusy(false)
    }
  }
  const field = (k: keyof typeof empty) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  return (
    <div className={cx(s.blk, s.custom)}>
      <h2>
        Add a custom provider <small>Your own gateway, a local model server, or any company that speaks the OpenAI or Anthropic API. Add as many as you like.</small>
      </h2>
      <form className={s.card} noValidate onSubmit={submit}>
        <div className={s.form2}>
          <div className={s.fld}>
            <label htmlFor="cName">Name</label>
            <input className={cx(s.inp, bad.name && s.bad)} id="cName" placeholder="Internal gateway" {...field('name')} />
            {bad.name && <span className={s.err}>Give it a name.</span>}
          </div>
          <div className={s.fld}>
            <label htmlFor="cStyle">API style</label>
            <select className={s.sel} id="cStyle" {...field('style')}>
              <option>OpenAI-compatible chat</option>
              <option>Anthropic-compatible messages</option>
            </select>
            {bad.style && <span className={s.err}>This server speaks to OpenAI-compatible endpoints for now.</span>}
          </div>
          <div className={cx(s.fld, s.full)}>
            <label htmlFor="cUrl">Base URL</label>
            <input className={cx(s.inp, 'mono', bad.url && s.bad)} id="cUrl" placeholder="https://llm.internal.example.com/v1" {...field('url')} />
            {bad.url && <span className={s.err}>Use an https address.</span>}
          </div>
          <div className={s.fld}>
            <label htmlFor="cHeader">Auth header</label>
            <input className={cx(s.inp, 'mono', bad.header && s.bad)} id="cHeader" {...field('header')} />
            {bad.header && <span className={s.err}>Use a header name of letters, numbers and dashes.</span>}
          </div>
          <div className={s.fld}>
            <label htmlFor="cKey">API key</label>
            <input className={cx(s.inp, 'mono', bad.key && s.bad)} id="cKey" type="password" placeholder="Paste a key" autoComplete="off" {...field('key')} />
            {bad.key && <span className={s.err}>Paste a key of at least 16 characters.</span>}
          </div>
          <div className={s.fld}>
            <label htmlFor="cFast">Model for Fast</label>
            <input className={cx(s.inp, 'mono')} id="cFast" placeholder="your-model-id" {...field('fast')} />
          </div>
          <div className={s.fld}>
            <label htmlFor="cDeep">Model for Deep</label>
            <input className={cx(s.inp, 'mono', bad.deep && s.bad)} id="cDeep" placeholder="your-model-id" {...field('deep')} />
            {bad.deep && <span className={s.err}>Add at least one model ID.</span>}
          </div>
        </div>
        <div className={s.cfoot}>
          <small>{state}</small>
          <button className={cx(s.btn, s.pri)} type="submit" disabled={busy}>
            {busy ? (
              <>
                <span className={s.spin} />
                Sending a test request
              </>
            ) : (
              'Test and add'
            )}
          </button>
        </div>
      </form>
    </div>
  )
}
