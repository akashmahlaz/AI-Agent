import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Dialog } from '@/app/ui-kit/dialog'
import { KitLayer } from '@/app/ui-kit/layer'
import { HOST_ABOUT, HOST_NAME, connectNetlify, connectVercel, connectedSay, hostsApi, type Host, type HostAccount, type HostId } from './data'
import { ago } from '@/lib/time'
import { said } from '@/app/projects/data'

// Connecting a host, from wherever it is needed: the task's Publish button,
// a project, or Integrations. A workspace has as many accounts at each as it
// likes: the ones it has are listed, and another is added. Supports OAuth (Vercel & Netlify), AWS IAM Role,
// AWS Access Keys, AWS Temporary Session Keys (SSO/STS), and BYOH custom hosts.

const POLICY = '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"amplify:*","Resource":"*"}]}'
const REGIONS = ['us-east-1', 'us-east-2', 'us-west-2', 'ca-central-1', 'sa-east-1', 'eu-west-1', 'eu-west-2', 'eu-central-1', 'eu-north-1', 'ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1']

type AwsMode = 'role' | 'keys' | 'session'

const Out = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>
    {children}
  </a>
)

const Region = ({ value, onChange }: { value: string; onChange: (r: string) => void }) => (
  <div className="fld">
    <label htmlFor="hreg">Region</label>
    <select id="hreg" className="sel" value={value} onChange={(e) => onChange(e.target.value)}>
      {REGIONS.map((r) => (
        <option key={r}>{r}</option>
      ))}
    </select>
  </div>
)

function parseAwsBlock(text: string): Partial<{ accessKeyId: string; secretAccessKey: string; sessionToken: string; region: string }> {
  const out: Partial<{ accessKeyId: string; secretAccessKey: string; sessionToken: string; region: string }> = {}
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/(?:export\s+)?(AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|AWS_REGION|AWS_DEFAULT_REGION)\s*=\s*['"]?([^\s'"]+)['"]?/)
    if (!m) continue
    const k = m[1]!
    const v = m[2]!
    if (k === 'AWS_ACCESS_KEY_ID') out.accessKeyId = v
    if (k === 'AWS_SECRET_ACCESS_KEY') out.secretAccessKey = v
    if (k === 'AWS_SESSION_TOKEN') out.sessionToken = v
    if ((k === 'AWS_REGION' || k === 'AWS_DEFAULT_REGION') && REGIONS.includes(v)) out.region = v
  }
  return out
}

export default function HostDialog({
  host,
  hosts,
  onClose,
  onDone,
  onCustom,
}: {
  host?: HostId
  hosts: Host[]
  onClose: () => void
  onDone: (message: string) => void
  onCustom?: () => void
}) {
  const qc = useQueryClient()
  const [picked, setPicked] = useState<HostId>(host ?? 'vercel')
  const [asking, setAsking] = useState(!!host)
  const [token, setToken] = useState('')
  const [aws, setAws] = useState({ accessKeyId: '', secretAccessKey: '', sessionToken: '', region: 'ap-south-1' })
  const [account, setAccount] = useState('')
  const [byHand, setByHand] = useState(false)
  const [awsMode, setAwsMode] = useState<AwsMode | null>(null)
  const [adding, setAdding] = useState(false)
  /** The account about to go; 'all' for every one. */
  const [sure, setSure] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const name = HOST_NAME[picked]
  const it = hosts.find((h) => h.id === picked)
  const accounts = it?.accounts ?? []
  const listing = asking && accounts.length > 0 && !adding
  const oauth = picked !== 'aws' && !byHand && !!it?.oauth
  const activeAwsMode: AwsMode = awsMode ?? (it?.roleLink ? 'role' : 'keys')
  const role = picked === 'aws' && activeAwsMode === 'role' ? it?.roleLink : null

  const refresh = () => {
    for (const key of ['hosts', 'publish', 'project']) void qc.invalidateQueries({ queryKey: [key] })
  }

  const connect = useMutation({
    mutationFn: () => {
      if (picked !== 'aws') return hostsApi.connect(picked, { token })
      if (activeAwsMode === 'role') return hostsApi.connect('aws', { account, region: aws.region })
      const payload: Record<string, string> = {
        accessKeyId: aws.accessKeyId,
        secretAccessKey: aws.secretAccessKey,
        region: aws.region,
      }
      if (activeAwsMode === 'session' && aws.sessionToken) payload.sessionToken = aws.sessionToken
      return hostsApi.connect('aws', payload)
    },
    onSuccess: (r) => {
      refresh()
      onDone(connectedSay(name, r.account, r.already))
    },
  })

  const drop = useMutation({
    mutationFn: (a: HostAccount | null) => hostsApi.disconnect(picked, a?.id),
    onSuccess: (_, a) => {
      refresh()
      setSure(null)
      if (!a || accounts.length < 2) onDone(a ? `${a.name} is disconnected` : `Every ${name} account is disconnected`)
    },
  })

  const go = useMutation({
    mutationFn: () => (picked === 'netlify' ? connectNetlify() : connectVercel()),
  })

  const busy = connect.isPending || drop.isPending || go.isPending || go.isSuccess
  const error = connect.error ?? drop.error ?? go.error
  const ready =
    oauth ||
    (picked === 'aws'
      ? activeAwsMode === 'role'
        ? !!it?.roleLink && account.replace(/\D/g, '').length === 12
        : activeAwsMode === 'session'
          ? !!(aws.accessKeyId && aws.secretAccessKey && aws.sessionToken && aws.region)
          : !!(aws.accessKeyId && aws.secretAccessKey && aws.region)
      : !!token)

  return (
    <KitLayer>
      <Dialog
        open
        noValidate
        title={!asking ? 'Where should it go live?' : listing ? `${name} accounts` : accounts.length ? `Add another ${name} account` : `Connect ${name}`}
        sub={!asking ? 'Connect a host once, and every project can be published there.' : listing ? 'Every project can be published to any of these. You choose which when you publish.' : accounts.length ? 'It stands next to the ones you have. One that is connected already only gets its new key.' : HOST_ABOUT[picked]}
        onClose={onClose}
        onSubmit={(v) => {
          if (v === 'cancel') return
          if (v === 'pick') setAsking(true)
          if (v === 'add') setAdding(true)
          if (v === 'back') {
            if (adding) setAdding(false)
            else setAsking(false)
            setByHand(false)
            setAwsMode(null)
          }
          if (v === 'save' && !busy && ready) oauth ? go.mutate() : connect.mutate()
          return false
        }}
        left={
          listing && accounts.length > 1 ? (
            <button type="button" className="btn red sm" disabled={busy} onClick={() => (sure === 'all' ? drop.mutate(null) : setSure('all'))}>
              {sure === 'all' ? `Disconnect all ${accounts.length}? Live sites stay up` : 'Disconnect all'}
            </button>
          ) : undefined
        }
        actions={
          <>
            {(asking && !host && !listing) || adding ? (
              <button className="btn" value="back" disabled={busy}>
                Back
              </button>
            ) : (
              <button className="btn" value="cancel">
                {listing ? 'Done' : 'Cancel'}
              </button>
            )}
            <button className="btn pri" value={listing ? 'add' : asking ? 'save' : 'pick'} disabled={asking && !listing && (busy || !ready)}>
              {!asking
                ? 'Continue'
                : listing
                  ? 'Add another account'
                : connect.isPending
                  ? `Checking with ${name}…`
                  : oauth
                    ? busy
                      ? `Opening ${name}…`
                      : `Continue on ${name}`
                    : 'Connect'}
            </button>
          </>
        }
      >
        {!asking ? (
          <>
            <div className="radios">
              {(Object.keys(HOST_ABOUT) as HostId[]).map((h) => (
                <label className="radio" key={h}>
                  <input type="radio" name="host" checked={picked === h} onChange={() => setPicked(h)} />
                  <span>
                    <b>{HOST_NAME[h]}</b>
                    <small>{hosts.find((x) => x.id === h)?.accounts?.map((a) => a.name).join(', ') || HOST_ABOUT[h]}</small>
                  </span>
                </label>
              ))}
            </div>
            {onCustom && (
              <button type="button" className="btn sm" style={{ justifySelf: 'start', marginTop: 4 }} onClick={onCustom}>
                + Add custom host (Render, Railway, Coolify, VPS…)
              </button>
            )}
          </>
        ) : listing ? (
          <div className="card">
            {accounts.map((a) => (
              <div className="row" key={a.id}>
                <div className="rl">
                  <b>{a.name}</b>
                  <small style={a.attention ? { color: 'var(--del)' } : undefined}>{a.attention ?? `Connected ${a.by ? `by ${a.by}, ` : ''}${said(ago(a.at))}`}</small>
                </div>
                <div className="rc">
                  {a.attention && (
                    <button className="btn sm pri" value="add">
                      Connect again
                    </button>
                  )}
                  <button type="button" className="btn sm red" disabled={busy} onClick={() => (sure === a.id ? drop.mutate(a) : setSure(a.id))}>
                    {sure === a.id ? 'Yes, disconnect' : 'Disconnect'}
                  </button>
                </div>
              </div>
            ))}
            {sure && sure !== 'all' && (
              <div className="cfoot">
                <small>Its live sites stay up. Projects can’t be published there until you connect it again.</small>
              </div>
            )}
          </div>
        ) : (
          <>
            {picked === 'aws' ? (
              <>
                <div className="seg" role="tablist" aria-label="AWS connection method">
                  {it?.roleLink && (
                    <button type="button" role="tab" aria-pressed={activeAwsMode === 'role'} onClick={() => setAwsMode('role')}>
                      IAM Role (1-Click)
                    </button>
                  )}
                  <button type="button" role="tab" aria-pressed={activeAwsMode === 'keys'} onClick={() => setAwsMode('keys')}>
                    Access Keys
                  </button>
                  <button type="button" role="tab" aria-pressed={activeAwsMode === 'session'} onClick={() => setAwsMode('session')}>
                    Session Keys (SSO/STS)
                  </button>
                </div>

                {activeAwsMode === 'role' && role ? (
                  <>
                    <p className="muted">
                      1. <Out href={role}>Open AWS</Out>, tick the IAM checkbox at the bottom, and press <b>Create stack</b>. It creates a scoped Amplify deploy role with no permanent keys.
                    </p>
                    <p className="muted">2. When AWS says it is complete, enter your 12-digit AWS account number below.</p>
                    <div className="fld">
                      <label htmlFor="hacc">AWS account number</label>
                      <input id="hacc" className="inp mono" inputMode="numeric" autoComplete="off" placeholder="1234 5678 9012" maxLength={16} value={account} onChange={(e) => setAccount(e.target.value)} />
                    </div>
                    <Region value={aws.region} onChange={(region) => setAws({ ...aws, region })} />
                  </>
                ) : activeAwsMode === 'session' ? (
                  <>
                    <p className="muted">
                      Connect with temporary AWS SSO or STS credentials. Paste your <code>export AWS_…</code> block below to auto-fill, or fill the fields manually.
                    </p>
                    <div className="fld">
                      <label htmlFor="hpaste">Quick paste (optional)</label>
                      <textarea
                        id="hpaste"
                        className="inp mono"
                        rows={3}
                        placeholder={'export AWS_ACCESS_KEY_ID=ASIA...\nexport AWS_SECRET_ACCESS_KEY=...\nexport AWS_SESSION_TOKEN=...'}
                        onChange={(e) => {
                          const parsed = parseAwsBlock(e.target.value)
                          if (Object.keys(parsed).length) setAws((prev) => ({ ...prev, ...parsed }))
                        }}
                      />
                    </div>
                    <div className="fld">
                      <label htmlFor="hkey">Access key ID</label>
                      <input id="hkey" className="inp mono" autoComplete="off" spellCheck={false} placeholder="ASIA..." value={aws.accessKeyId} onChange={(e) => setAws({ ...aws, accessKeyId: e.target.value.trim() })} />
                    </div>
                    <div className="fld">
                      <label htmlFor="hsec">Secret access key</label>
                      <input id="hsec" className="inp mono" type="password" autoComplete="new-password" value={aws.secretAccessKey} onChange={(e) => setAws({ ...aws, secretAccessKey: e.target.value.trim() })} />
                    </div>
                    <div className="fld">
                      <label htmlFor="hsess">Session token</label>
                      <input id="hsess" className="inp mono" type="password" autoComplete="new-password" value={aws.sessionToken} onChange={(e) => setAws({ ...aws, sessionToken: e.target.value.trim() })} />
                    </div>
                    <Region value={aws.region} onChange={(region) => setAws({ ...aws, region })} />
                  </>
                ) : (
                  <>
                    <p className="muted">
                      In AWS, create an <Out href="https://console.aws.amazon.com/iam/home#/users">IAM user</Out> with this Amplify-only policy and generate an access key.
                    </p>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() =>
                        void navigator.clipboard.writeText(POLICY).then(
                          () => setCopied(true),
                          () => setCopied(false),
                        )
                      }
                    >
                      {copied ? 'Policy copied' : 'Copy the policy'}
                    </button>
                    <div className="fld">
                      <label htmlFor="hkey">Access key ID</label>
                      <input id="hkey" className="inp mono" autoComplete="off" spellCheck={false} placeholder="AKIA..." value={aws.accessKeyId} onChange={(e) => setAws({ ...aws, accessKeyId: e.target.value.trim() })} />
                    </div>
                    <div className="fld">
                      <label htmlFor="hsec">Secret access key</label>
                      <input id="hsec" className="inp mono" type="password" autoComplete="new-password" value={aws.secretAccessKey} onChange={(e) => setAws({ ...aws, secretAccessKey: e.target.value.trim() })} />
                    </div>
                    <Region value={aws.region} onChange={(region) => setAws({ ...aws, region })} />
                  </>
                )}
              </>
            ) : (
              <>
                {it?.oauth && (
                  <div className="seg" role="tablist" aria-label={`${name} connection method`}>
                    <button type="button" role="tab" aria-pressed={!byHand} onClick={() => setByHand(false)}>
                      Continue with {name}
                    </button>
                    <button type="button" role="tab" aria-pressed={byHand} onClick={() => setByHand(true)}>
                      Access Token
                    </button>
                  </div>
                )}

                {oauth ? (
                  <p className="muted">
                    {name} asks which account lovecode may deploy to, then brings you right back here. No tokens to copy.{accounts.length > 0 && ` For a different account, sign in to that one on ${name} first.`}
                  </p>
                ) : (
                  <>
                    <p className="muted">
                      {picked === 'vercel' ? (
                        <>
                          Make a token on <Out href="https://vercel.com/account/settings/tokens">Vercel’s Tokens page</Out>, for the team your sites belong to, and paste it here.
                        </>
                      ) : (
                        <>
                          Make a personal access token on <Out href="https://app.netlify.com/user/applications#personal-access-tokens">Netlify’s Applications page</Out> and paste it here.
                        </>
                      )}
                    </p>
                    <div className="fld">
                      <label htmlFor="htok">{name} token</label>
                      <input id="htok" className="inp mono" type="password" autoComplete="new-password" value={token} autoFocus onChange={(e) => setToken(e.target.value.trim())} />
                    </div>
                  </>
                )}
              </>
            )}

            {!oauth && !role && (
              <p className="muted" style={{ fontSize: 12.5 }}>
                Checked with {name}, then encrypted. Nobody can read it here again, and the agent never sees it.
              </p>
            )}
          </>
        )}
        {error && (
          <span role="alert" style={{ color: 'var(--del)', fontSize: 13 }}>
            {error.message}
          </span>
        )}
      </Dialog>
    </KitLayer>
  )
}
