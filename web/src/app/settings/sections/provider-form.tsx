// Adding a provider of one's own, or changing its key. First which one, then
// only what that one needs: a key for most, a role or project for the clouds,
// and the address and its way of speaking for any other endpoint. The server
// asks the provider for its models before it saves anything.
import { useState } from 'react'
import { Dialog } from '@/app/ui-kit/dialog'
import { KitLayer } from '@/app/ui-kit/layer'
import { ProviderTiles } from '@/components/settings/provider-tiles'
import { recommendedProviderIds } from '@/components/settings/provider-catalog'
import type { Row } from './providers'

/** What POST /providers takes besides the provider's id. */
export interface Sent {
  apiKey?: string
  baseUrl?: string
  model?: string
  apiStyle?: string
  authHeader?: string
  fastModel?: string
  deepModel?: string
  projectId?: string
  serviceAccount?: string
  roleArn?: string
  region?: string
}

interface Field {
  k: keyof Sent | 'name'
  label: string
  hint?: string
  placeholder?: string
  secret?: boolean
  options?: [value: string, label: string][]
  /** Why what they typed can't be right. */
  bad?: (v: string) => string | false
}

const CUSTOM = 'custom'
const https = (v: string) => !/^https:\/\/[^\s/]+\.[^\s]+$/.test(v) && 'Use an https address.'
const key = (name: string): Field => ({ k: 'apiKey', label: `${name} API key`.trim(), secret: true, bad: (v) => (v.length < 8 || /\s/.test(v)) && 'That key looks too short. Paste the whole key, with no spaces.' })

/** What each kind needs. */
function fieldsOf(row: Row | undefined, id: string, editing: boolean): Field[] {
  if (id === 'azure') return [{ k: 'baseUrl', label: 'Resource endpoint', placeholder: 'https://your-resource.openai.azure.com', bad: https }, key('Azure')]
  if (id === 'bedrock')
    return [
      { k: 'roleArn', label: 'Role ARN', placeholder: 'arn:aws:iam::123456789012:role/agents', hint: 'A role in your account that lovecode may take on. No key is kept.', bad: (v) => !/^arn:aws[a-z-]*:iam::\d{12}:role\/\S+$/.test(v) && 'Paste the role ARN, like arn:aws:iam::123456789012:role/agents' },
      { k: 'region', label: 'Region', options: ['ap-south-1', 'eu-central-1', 'us-east-1'].map((r) => [r, r]) },
    ]
  if (id === 'vertex')
    return [
      { k: 'projectId', label: 'Project ID', bad: (v) => !v && 'Paste the project ID.' },
      { k: 'serviceAccount', label: 'Service account email', placeholder: 'agents@project.iam.gserviceaccount.com', bad: (v) => !/@.+\.iam\.gserviceaccount\.com$/.test(v) && 'Paste the service account email.' },
    ]
  if (id === CUSTOM || !row?.meta)
    return [
      ...(editing ? [] : [{ k: 'name', label: 'Name', placeholder: 'Internal gateway', bad: (v: string) => !/[a-z0-9]/i.test(v) && 'Give it a name.' } satisfies Field]),
      { k: 'baseUrl', label: 'Address', placeholder: 'https://llm.example.com/v1', bad: https },
      key(''),
      { k: 'apiStyle', label: 'Speaks', options: [['openai', 'OpenAI chat'], ['anthropic', 'Anthropic messages']] },
      { k: 'authHeader', label: 'Key header', placeholder: 'Authorization', bad: (v) => !!v && !/^[A-Za-z0-9-]{1,64}$/.test(v) && 'Use letters, numbers and dashes.' },
      { k: 'deepModel', label: 'Main model', placeholder: 'model-id', bad: (v) => !v && 'Type the model’s id.' },
      { k: 'fastModel', label: 'Model for quick work (optional)', placeholder: 'model-id' },
    ]
  return [key(row.name), { k: 'baseUrl', label: 'Address (optional)', placeholder: row.meta.defaultBaseUrl ?? 'The provider’s own', hint: 'Only if your key belongs to another endpoint.', bad: (v) => !!v && https(v) }]
}

export function ProviderForm({ rows, row: given, onClose, onConnect }: {
  rows: Row[]
  /** Connected already: its key is changed. */
  row?: Row
  onClose: () => void
  onConnect: (row: Row, v: Sent) => Promise<void>
}) {
  const [id, setId] = useState(given?.id ?? '')
  const [find, setFind] = useState('')
  const was = given?.profile
  const [v, setV] = useState<Partial<Record<Field['k'], string>>>({ baseUrl: was?.baseUrl ?? '', apiStyle: was?.apiStyle ?? 'openai', authHeader: was?.authHeader ?? '', fastModel: was?.tierModels?.fast ?? '', deepModel: was?.tierModels?.deep ?? '', region: 'ap-south-1' })
  const [bad, setBad] = useState<Partial<Record<Field['k'], string>>>({})
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const row = given ?? rows.find((r) => r.id === id)
  const fields = id ? fieldsOf(row, id, !!given) : []
  const q = find.trim().toLowerCase()
  const rank = (r: Row) => (recommendedProviderIds.indexOf(r.id) + 1 || 99)
  const tiles = [
    ...rows
      .filter((r) => r.meta && r.name.toLowerCase().includes(q))
      .sort((a, b) => rank(a) - rank(b))
      .map((r) => ({ id: r.id, name: r.name, note: r.profile ? 'Connected' : undefined })),
    { id: CUSTOM, name: 'Another endpoint', note: 'Your gateway, or any company' },
  ]
  const pick = (next: string) => {
    setId(next)
    setBad({})
    setErr('')
    setV((o) => ({ ...o, apiKey: '', baseUrl: '' }))
  }
  const save = async () => {
    const at = (k: Field['k']) => (v[k] ?? '').trim()
    const wrong = Object.fromEntries(fields.flatMap((f) => (f.bad?.(at(f.k)) ? [[f.k, f.bad(at(f.k))]] : [])))
    setBad(wrong)
    if (Object.keys(wrong).length) return
    const custom = fields.some((f) => f.k === 'apiStyle')
    const to: Row = given ?? (custom ? { id: 'custom-' + at('name').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), name: at('name'), desc: '' } : row!)
    const sent: Sent = Object.fromEntries(fields.filter((f) => f.k !== 'name' && at(f.k)).map((f) => [f.k, at(f.k)]))
    if (custom) {
      sent.authHeader ||= 'Authorization'
      sent.model = `${to.id}/${sent.deepModel}`
    }
    setBusy(true)
    setErr('')
    try {
      await onConnect(to, sent)
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Something went wrong')
      setBusy(false)
    }
  }
  const name = id === CUSTOM ? 'another endpoint' : (row?.name ?? '')
  return (
    <KitLayer>
      <Dialog
        open
        noValidate
        wide={!id}
        title={given ? `Change the key for ${given.name}` : id ? `Connect ${name}` : 'Add a provider'}
        sub={given ? 'The new one is tried first. If it doesn’t work, the saved one stays.' : id ? 'You pay them directly, with no markup from us.' : 'With your own key, its models are yours to use here and in the terminal.'}
        onClose={onClose}
        onSubmit={(x) => {
          if (x === 'cancel') return
          if (x === 'back') pick('')
          if (x === 'save' && !busy) void save()
          return false
        }}
        actions={
          <>
            {id && !given ? (
              <button className="btn" value="back" disabled={busy}>
                Back
              </button>
            ) : (
              <button className="btn" value="cancel">
                Cancel
              </button>
            )}
            {id && (
              <button className="btn pri" value="save" disabled={busy}>
                {busy && <span className="spin" />}
                {busy ? 'Trying the key' : given ? 'Save the new key' : 'Connect'}
              </button>
            )}
          </>
        }
      >
        {!id ? (
          <>
            <input className="inp" type="search" placeholder="Find a provider" aria-label="Find a provider" autoFocus value={find} onChange={(e) => setFind(e.target.value)} />
            <ProviderTiles items={tiles} onPick={pick} />
          </>
        ) : (
          fields.map((f, i) => (
            <div className="fld" key={f.k}>
              <label htmlFor={`pf-${f.k}`}>{f.label}</label>
              {f.options ? (
                <select id={`pf-${f.k}`} className="sel" value={v[f.k] ?? ''} onChange={(e) => setV({ ...v, [f.k]: e.target.value })}>
                  {f.options.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={`pf-${f.k}`}
                  className={f.k === 'name' ? 'inp' : 'inp mono'}
                  type={f.secret ? 'password' : 'text'}
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus={i === 0}
                  placeholder={f.placeholder}
                  aria-invalid={!!bad[f.k]}
                  value={v[f.k] ?? ''}
                  onChange={(e) => setV({ ...v, [f.k]: e.target.value })}
                />
              )}
              {bad[f.k] ? (
                <span className="hint" role="alert" style={{ color: 'var(--del)' }}>
                  {bad[f.k]}
                </span>
              ) : (
                (f.hint || (f.secret && row?.meta?.website)) && (
                  <span className="hint">
                    {f.hint ?? (
                      <a className="lnk" href={row!.meta!.website} target="_blank" rel="noreferrer">
                        Get a key from {row!.name}
                      </a>
                    )}
                  </span>
                )
              )}
            </div>
          ))
        )}
        {err && (
          <div className="errbox" role="alert">
            {err}
          </div>
        )}
      </Dialog>
    </KitLayer>
  )
}
