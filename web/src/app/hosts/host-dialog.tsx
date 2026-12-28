import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Dialog } from '@/app/ui-kit/dialog'
import { KitLayer } from '@/app/ui-kit/layer'
import { HOST_ABOUT, HOST_NAME, connectVercel, hostsApi, type Host, type HostId } from './data'

// Connecting a host, from wherever it is needed: the task's Publish button,
// a project, or Integrations. Picks one, asks for its key with the way to
// make one, and checks it with the host before anything is saved.

const POLICY = '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"amplify:*","Resource":"*"}]}'
const REGIONS = ['us-east-1', 'us-east-2', 'us-west-2', 'ca-central-1', 'sa-east-1', 'eu-west-1', 'eu-west-2', 'eu-central-1', 'eu-north-1', 'ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1']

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

export default function HostDialog({ host, hosts, onClose, onDone }: { host?: HostId; hosts: Host[]; onClose: () => void; onDone: (message: string) => void }) {
  const qc = useQueryClient()
  const [picked, setPicked] = useState<HostId>(host ?? 'vercel')
  const [asking, setAsking] = useState(!!host)
  const [token, setToken] = useState('')
  const [aws, setAws] = useState({ accessKeyId: '', secretAccessKey: '', region: 'us-east-1' })
  const [account, setAccount] = useState('')
  // A key by hand, though the host has a shorter way.
  const [byHand, setByHand] = useState(false)
  const [sure, setSure] = useState(false)
  const [copied, setCopied] = useState(false)
  const now = hosts.find((h) => h.id === picked && h.connected)
  const name = HOST_NAME[picked]
  const it = hosts.find((h) => h.id === picked)
  const oauth = !byHand && !!it?.oauth
  const role = byHand ? null : it?.roleLink
  const refresh = () => {
    for (const key of ['hosts', 'publish', 'project']) void qc.invalidateQueries({ queryKey: [key] })
  }
  const connect = useMutation({
    mutationFn: () => hostsApi.connect(picked, picked !== 'aws' ? { token } : role ? { account, region: aws.region } : aws),
    onSuccess: (r) => {
      refresh()
      onDone(`${name} is connected (${r.account})`)
    },
  })
  const drop = useMutation({
    mutationFn: () => hostsApi.disconnect(picked),
    onSuccess: () => {
      refresh()
      onDone(`${name} is disconnected`)
    },
  })
  const go = useMutation({ mutationFn: connectVercel })
  // Leaving for Vercel's page: busy until this one is gone.
  const busy = connect.isPending || drop.isPending || go.isPending || go.isSuccess
  const error = connect.error ?? drop.error ?? go.error
  const ready = oauth || (role ? account.replace(/\D/g, '').length === 12 : picked === 'aws' ? aws.accessKeyId && aws.secretAccessKey && aws.region : token)

  return (
    <KitLayer>
      <Dialog
        open
        noValidate
        title={!asking ? 'Where should it go live?' : now ? name : `Connect ${name}`}
        sub={!asking ? 'Connect a host once, and every project can be published there.' : now ? `Connected as ${now.account ?? name}${now.by ? ` by ${now.by}` : ''}` : HOST_ABOUT[picked]}
        onClose={onClose}
        onSubmit={(v) => {
          if (v === 'cancel') return
          if (v === 'pick') setAsking(true)
          if (v === 'back') setAsking(false)
          if (v === 'save' && !busy && ready) oauth ? go.mutate() : connect.mutate()
          if (v === 'drop' && !busy) sure ? drop.mutate() : setSure(true)
          return false
        }}
        left={
          asking && now ? (
            <button className="btn red sm" value="drop" disabled={busy}>
              {sure ? 'Disconnect? Live sites stay up' : 'Disconnect'}
            </button>
          ) : undefined
        }
        actions={
          <>
            {asking && !host && !now ? (
              <button className="btn" value="back" disabled={busy}>
                Back
              </button>
            ) : (
              <button className="btn" value="cancel">
                Cancel
              </button>
            )}
            <button className="btn pri" value={asking ? 'save' : 'pick'} disabled={asking && (busy || !ready)}>
              {!asking ? 'Continue' : connect.isPending ? `Checking with ${name}…` : oauth ? (busy ? 'Opening Vercel…' : 'Continue on Vercel') : now ? 'Replace the key' : 'Connect'}
            </button>
          </>
        }
      >
        {!asking ? (
          <div className="radios">
            {(Object.keys(HOST_ABOUT) as HostId[]).map((h) => (
              <label className="radio" key={h}>
                <input type="radio" name="host" checked={picked === h} onChange={() => setPicked(h)} />
                <span>
                  <b>{HOST_NAME[h]}</b>
                  <small>{hosts.some((x) => x.id === h && x.connected) ? 'Connected' : HOST_ABOUT[h]}</small>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <>
            {now?.attention && <div className="errbox">{now.attention}</div>}
            {oauth ? (
              <p className="muted">Vercel asks which account and projects lovecode may use, then brings you back here. There is no key to copy.</p>
            ) : role ? (
              <>
                <p className="muted">
                  1. <Out href={role}>Open AWS</Out>, tick the box about IAM at the bottom and press <b>Create stack</b>. It makes a role that can only publish sites. Delete the stack any time to take that back.
                </p>
                <p className="muted">2. When AWS says it is complete, put your account number here. It is in the menu at the top right there.</p>
                <div className="fld">
                  <label htmlFor="hacc">AWS account number</label>
                  <input id="hacc" className="inp mono" inputMode="numeric" autoComplete="off" placeholder="1234 5678 9012" maxLength={16} value={account} onChange={(e) => setAccount(e.target.value)} />
                </div>
                <Region value={aws.region} onChange={(region) => setAws({ ...aws, region })} />
              </>
            ) : picked === 'aws' ? (
              <>
                <p className="muted">
                  In AWS, make a <Out href="https://console.aws.amazon.com/iam/home#/users">new IAM user</Out> that can only use Amplify, with this policy, and create an access key for it.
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
                  <input id="hkey" className="inp mono" autoComplete="off" spellCheck={false} value={aws.accessKeyId} onChange={(e) => setAws({ ...aws, accessKeyId: e.target.value.trim() })} />
                </div>
                <div className="fld">
                  <label htmlFor="hsec">Secret access key</label>
                  <input id="hsec" className="inp mono" type="password" autoComplete="new-password" value={aws.secretAccessKey} onChange={(e) => setAws({ ...aws, secretAccessKey: e.target.value.trim() })} />
                </div>
                <Region value={aws.region} onChange={(region) => setAws({ ...aws, region })} />
              </>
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
            {(it?.oauth || it?.roleLink) && (
              <button type="button" className="btn sm ghost" style={{ justifySelf: 'start', alignSelf: 'flex-start' }} disabled={busy} onClick={() => setByHand(!byHand)}>
                {byHand ? 'Connect without a key' : picked === 'aws' ? 'Use an access key instead' : 'Paste a token instead'}
              </button>
            )}
            {!oauth && !role && (
              <p className="muted" style={{ fontSize: 12.5 }}>
                Checked with {name}, then encrypted. Nobody can read it here again, and the agent never sees it.
              </p>
            )}
            {error && (
              <span role="alert" style={{ color: 'var(--del)', fontSize: 13 }}>
                {error.message}
              </span>
            )}
          </>
        )}
      </Dialog>
    </KitLayer>
  )
}
