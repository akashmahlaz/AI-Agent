import '@/app/ui-kit/kit.css'
import './tokens.css'
// Service accounts and API tokens (design: tokens.html): machine identities
// for CI and scripts with a role, repositories, scopes and an end date;
// tokens shown once, then sealed; rotate with an overlap and see what would
// notice; revoke; and the personal tokens admins can see and revoke.
// Four preview states: Filled, Loading, No accounts and Error. Sample data
// until the server has service accounts.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { route } from '@/app/org/routes'
import { reducedMotion } from '@/app/ui-kit/cx'
import { PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { AdminTop, useAdminScroller } from '../shell'
import { AccountDetail, AccountList } from './accounts'
import { NewDialog, RevokeDialog, RotateDialog } from './dialogs'
import { Plus } from './icons'
import { PersonalTokens } from './personal'
import { Empty, ErrorState, Loading, Rules, StaleBanner, Strip } from './sections'
import { freshAccounts, PERSONAL_TOKENS, STALE_ID, type PersonalToken, type ServiceAccount } from './tokens.data'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'No accounts'],
  ['error', 'Error'],
] as const
type View = (typeof STATES)[number][0]

const ul = { textDecoration: 'underline', textUnderlineOffset: 3 } as const

export function TokensPage() {
  const [state, setState] = usePreview(STATES)
  // What is drawn. The first time Filled opens it shows Loading for a moment.
  const [view, setView] = useState<View>(state === 'filled' ? 'loading' : state)
  const loaded = useRef(false)
  const [accounts, setAccounts] = useState<ServiceAccount[]>(freshAccounts)
  const [cur, setCur] = useState<string | null>('ci-bot')
  const [tokens, setTokens] = useState<PersonalToken[]>(PERSONAL_TOKENS)
  const [gone, setGone] = useState<number[]>([])
  const [rotId, setRotId] = useState<string | null>(null)
  const [revId, setRevId] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  // The account a dialog shows stays put while it closes.
  const [rotFor, setRotFor] = useState<string | null>(null)
  const [revFor, setRevFor] = useState<string | null>(null)
  const [toastNode, toast] = useToast()
  const scroller = useAdminScroller()
  const det = useRef<HTMLDivElement>(null)

  // Draw a state, as the design's setState does.
  const show = useCallback((v: View) => {
    setView(v)
    if (v === 'filled') setAccounts((a) => (a.length ? a : freshAccounts()))
    if (v === 'empty') setAccounts([])
  }, [])

  useEffect(() => {
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      show('loading')
      const t = setTimeout(() => show('filled'), 600)
      return () => clearTimeout(t)
    }
    show(state)
  }, [state, show])

  // Keep a valid account picked.
  useEffect(() => {
    if (view === 'filled' && accounts.length && !accounts.some((s) => s.id === cur)) setCur(accounts[0]!.id)
  }, [view, accounts, cur])

  const toDetail = () => det.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })
  const pick = (id: string, focus?: boolean) => {
    setCur(id)
    if (focus) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.pg-tokens .sa[data-id="${id}"]`)?.focus())
    else if (matchMedia('(max-width:1080px)').matches || (scroller?.clientWidth ?? 9999) < 1080) toDetail()
  }

  const openRot = (id: string) => {
    setRotFor(id)
    setRotId(id)
  }
  const openRev = (id: string) => {
    setRevFor(id)
    setRevId(id)
  }

  const rotated = (id: string, h: number, tail: string) => {
    setAccounts((a) =>
      a.map((s) =>
        s.id !== id
          ? s
          : {
              ...s,
              st: s.st === 'off' ? '' : s.st,
              tokens: [
                { n: 'main', end: tail, created: 'Just now', used: 'not yet', st: 'live' as const },
                ...(h ? s.tokens.filter((t) => t.st !== 'grace').map((t) => ({ ...t, n: 'previous', st: 'grace' as const, h: Math.min(h, 24) })) : []),
              ],
            },
      ),
    )
    toast(h ? `Rotated ${id}. The old token works for ${h === 168 ? '7 more days' : h === 1 ? '1 more hour' : '24 more hours'}.` : `Rotated ${id}. The old token has stopped.`)
  }

  const revoked = (id: string) => {
    const left = accounts.filter((s) => s.id !== id)
    setAccounts(left)
    if (cur === id) setCur(left[0]?.id ?? null)
    if (!left.length) return setView('empty')
    toast(`Revoked ${id}. Its next call gets a 401, and the audit log has the record.`)
  }

  const created = (s: ServiceAccount) => {
    setAccounts((a) => (a.some((x) => x.id === s.id) ? a : [s, ...a]))
    setCur(s.id)
    setView('filled')
  }

  const revokePersonal = (p: PersonalToken) => {
    setGone((g) => [...g, p.i])
    setTimeout(() => {
      setTokens((t) => t.filter((x) => x.i !== p.i))
      setGone((g) => g.filter((x) => x !== p.i))
    }, 300)
    const idx = tokens.indexOf(p)
    toast(`Revoked ${p.n.split(' ')[0]}'s “${p.t}” token. Their scripts get a 401 from now on.`, () =>
      setTokens((t) => {
        const n = t.filter((x) => x.i !== p.i)
        n.splice(idx, 0, p)
        return n
      }),
    )
  }
  const revokeStale = () => {
    const out = tokens.filter((p) => p.k === 1)
    setTokens((t) => t.filter((p) => p.k !== 1))
    toast(`Revoked ${out.length} tokens nobody used in 30 days. Owners get an email.`, () => setTokens((t) => [...t, ...out.filter((p) => !t.includes(p))].sort((a, b) => a.i - b.i)))
  }

  const tokenCount = accounts.reduce((a, s) => a + s.tokens.length, 0)
  const account = accounts.find((s) => s.id === cur)
  return (
    <div className="wrap pg-tokens">
      <AdminTop>
        {view !== 'empty' && (
          <button type="button" className="btn pri" onClick={() => setNewOpen(true)}>
            <Plus />
            <span className="lw">New service account</span>
            <span className="ls">New</span>
          </button>
        )}
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>Keys that aren't people</h1>
          <p>
            Service accounts let CI, scripts and bots hand work to the agents without borrowing anyone's login. Each one has a role, a short list of repositories and an end date, and every call it makes lands in the{' '}
            <Link to={route('/admin/audit')} style={ul}>
              audit log
            </Link>
            .
          </p>
        </div>
      </div>

      {view === 'filled' && (
        <div>
          <Strip accounts={accounts} />
          {accounts.some((s) => s.id === STALE_ID) && (
            <StaleBanner
              onLook={() => {
                setCur(STALE_ID)
                requestAnimationFrame(toDetail)
              }}
              onRevoke={() => openRev(STALE_ID)}
            />
          )}
          <Rules />
          <div className="blk mt">
            <h2>
              Service accounts{' '}
              <small>
                {accounts.length} accounts · {tokenCount} tokens
              </small>
            </h2>
            <div className="sagrid">
              <AccountList accounts={accounts} cur={cur} onPick={pick} />
              <AccountDetail s={account} detRef={det} onRotate={openRot} onRevoke={openRev} />
            </div>
          </div>
          <PersonalTokens tokens={tokens} gone={gone} onRevoke={revokePersonal} onRevokeStale={revokeStale} />
        </div>
      )}
      {view === 'loading' && <Loading />}
      {view === 'empty' && <Empty onNew={() => setNewOpen(true)} />}
      {view === 'error' && <ErrorState onRetry={() => setState('filled')} />}

      <RotateDialog account={accounts.find((s) => s.id === rotFor)} open={rotId != null} onClose={() => setRotId(null)} onRotated={rotated} toast={toast} />
      <RevokeDialog account={accounts.find((s) => s.id === revFor)} open={revId != null} onClose={() => setRevId(null)} onRevoked={revoked} />
      <NewDialog open={newOpen} onClose={() => setNewOpen(false)} existing={accounts.map((s) => s.id)} onCreated={created} toast={toast} />
      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
