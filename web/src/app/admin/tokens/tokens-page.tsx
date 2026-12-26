import '@/app/ui-kit/kit.css'
import './tokens.css'
// Service accounts and API tokens (design: tokens.html): machine identities
// for CI and scripts with a role, repositories, scopes and an end date;
// tokens shown once, then sealed; rotate with an overlap and see what would
// notice; revoke; and the personal tokens admins can see and revoke.
// Four preview states: Filled, Loading, No accounts and Error. Filled shows
// the live workspace's accounts and tokens from the server (and turns into
// Loading, No accounts or Error as the real data does); the other states
// keep the design's sample.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errText, groupsQuery, rolesQuery, short } from '@/app/org/api'
import { route } from '@/app/org/routes'
import { useWorkspaceId, useWorkspaces } from '@/app/org/workspace'
import { reducedMotion } from '@/app/ui-kit/cx'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { AdminTop, useAdminScroller } from '../shell'
import { AccountDetail, AccountList } from './accounts'
import { NewDialog, RevokeDialog, RotateDialog, type NewChoices } from './dialogs'
import { Plus } from './icons'
import { PersonalTokens } from './personal'
import { Empty, ErrorState, Loading, Rules, StaleBanner, Strip } from './sections'
import { chartDays, fpShort, personalQuery, toAccount, toPersonal, tokensApi, tokensQuery, type ApiAccount } from './tokens.api'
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
  const qc = useQueryClient()
  const wsId = useWorkspaceId()
  const wsName = useWorkspaces().current?.name
  const live = state === 'filled' && !!wsId
  const ws = wsId ?? ''
  const aQ = useQuery({ ...tokensQuery(ws), enabled: live })
  const pQ = useQuery({ ...personalQuery(ws), enabled: live })
  const gQ = useQuery({ ...groupsQuery(ws), enabled: live })
  const rQ = useQuery({ ...rolesQuery(ws), enabled: live })
  const colour = useCallback((gid: string | null) => gQ.data?.groups.find((g) => g.id === gid)?.colour ?? 'var(--soft)', [gQ.data])
  // What is drawn. The first time Filled opens it shows Loading for a moment.
  const [view, setView] = useState<View>(state === 'filled' ? 'loading' : state)
  const loaded = useRef(false)
  const [accounts, setAccounts] = useState<ServiceAccount[]>(DESIGN_TOOLS ? freshAccounts : [])
  const [cur, setCur] = useState<string | null>('ci-bot')
  const [tokens, setTokens] = useState<PersonalToken[]>(DESIGN_TOOLS ? PERSONAL_TOKENS : [])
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

  // Live: the view follows the real data.
  useEffect(() => {
    if (!live) return
    if (aQ.isError && !aQ.data) return setView('error')
    if (!aQ.data || !pQ.data) return setView('loading')
    const list = aQ.data.accounts.map((a) => toAccount(a, colour))
    setAccounts(list)
    setTokens(pQ.data.map(toPersonal))
    setView(list.length ? 'filled' : 'empty')
  }, [live, aQ.data, aQ.isError, pQ.data, colour])

  useEffect(() => {
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (live || !DESIGN_TOOLS) return
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      show('loading')
      const t = setTimeout(() => show('filled'), 600)
      return () => clearTimeout(t)
    }
    show(state)
  }, [state, show, live])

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

  const refresh = () => qc.invalidateQueries({ queryKey: ['workspace', ws, 'service-accounts'] })
  const rotated = (id: string, h: number, tail: string) => {
    if (live) void refresh()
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
    if (live) void refresh()
    const left = accounts.filter((s) => s.id !== id)
    setAccounts(left)
    if (cur === id) setCur(left[0]?.id ?? null)
    if (!left.length) return setView('empty')
    toast(`Revoked ${id}. Its next call gets a 401, and the audit log has the record.`)
  }

  const created = (s: ServiceAccount) => {
    if (live) void refresh()
    setAccounts((a) => (a.some((x) => x.id === s.id) ? a : [s, ...a]))
    setCur(s.id)
    setView('filled')
  }

  // A real revoke can't be taken back, so in the live workspace it's sent
  // once the toast's Undo has gone (or at once if the page closes first).
  const pending = useRef(new Map<string, () => void>())
  useEffect(() => {
    const p = pending.current
    return () => p.forEach((send) => send())
  }, [])
  const later = (key: string, send: () => Promise<unknown>) => {
    let done = false
    const go = () => {
      if (done) return
      done = true
      clearTimeout(t)
      pending.current.delete(key)
      send().then(
        () => qc.invalidateQueries({ queryKey: ['workspace', ws, 'personal-tokens'] }),
        (e) => {
          toast(errText(e))
          void qc.invalidateQueries({ queryKey: ['workspace', ws, 'personal-tokens'] })
        },
      )
    }
    const t = setTimeout(go, 5000)
    pending.current.set(key, go)
    return () => {
      done = true
      clearTimeout(t)
      pending.current.delete(key)
    }
  }
  const revokePersonal = (p: PersonalToken) => {
    const cancel = live && p.id ? later(p.id, () => tokensApi.revokePersonal(ws, p.id!)) : () => {}
    setGone((g) => [...g, p.i])
    setTimeout(() => {
      setTokens((t) => t.filter((x) => x.i !== p.i))
      setGone((g) => g.filter((x) => x !== p.i))
    }, 300)
    const idx = tokens.indexOf(p)
    toast(`Revoked ${p.n.split(' ')[0]}'s “${p.t}” token. Their scripts get a 401 from now on.`, () => {
      cancel()
      setTokens((t) => {
        const n = t.filter((x) => x.i !== p.i)
        n.splice(idx, 0, p)
        return n
      })
    })
  }
  const revokeStale = () => {
    const out = tokens.filter((p) => p.k === 1)
    const cancel = live ? later('unused', () => tokensApi.revokeUnused(ws)) : () => {}
    setTokens((t) => t.filter((p) => p.k !== 1))
    toast(`Revoked ${out.length} tokens nobody used in 30 days. Owners get an email.`, () => {
      cancel()
      setTokens((t) => [...t, ...out.filter((p) => !t.includes(p))].sort((a, b) => a.i - b.i))
    })
  }

  // Live: what the dialogs offer and the calls they make.
  const choices = useMemo<NewChoices | undefined>(() => {
    if (!live || !gQ.data || !rQ.data) return undefined
    const roles = rQ.data.roles.filter((r) => (r.builtIn ? r.id === 'member' || r.id === 'viewer' : true)).map((r) => ({ id: r.id, n: r.name }))
    return { groups: gQ.data.groups.map((g) => ({ id: g.id, n: g.name, repos: g.repos.map(short) })), roles, repos: gQ.data.repos.map(short) }
  }, [live, gQ.data, rQ.data])
  const sidOf = (id: string | null) => accounts.find((s) => s.id === id)?.sid ?? ''
  const realNow = () => new Date()

  const tokenCount = accounts.reduce((a, s) => a + s.tokens.length, 0)
  const account = accounts.find((s) => s.id === cur)
  // The stale banner: the sample's deploy-preview, or the live account quiet longest.
  const stale = live ? accounts.filter((s) => s.st === 'off').sort((a, b) => (b.quiet ?? 0) - (a.quiet ?? 0))[0] : accounts.find((s) => s.id === STALE_ID)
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
          <Strip accounts={accounts} quietPersonal={tokens.filter((p) => p.k === 1).length} />
          {stale && (
            <StaleBanner
              account={stale}
              onLook={() => {
                setCur(stale.id)
                requestAnimationFrame(toDetail)
              }}
              onRevoke={() => openRev(stale.id)}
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
              <AccountDetail s={account} detRef={det} onRotate={openRot} onRevoke={openRev} days={live ? chartDays() : undefined} />
            </div>
          </div>
          <PersonalTokens tokens={tokens} gone={gone} onRevoke={revokePersonal} onRevokeStale={revokeStale} />
        </div>
      )}
      {view === 'loading' && <Loading />}
      {view === 'empty' && <Empty onNew={() => setNewOpen(true)} ws={live ? wsName : undefined} />}
      {view === 'error' && <ErrorState onRetry={() => (live ? void aQ.refetch() : setState('filled'))} />}

      <RotateDialog
        account={accounts.find((s) => s.id === rotFor)}
        open={rotId != null}
        onClose={() => setRotId(null)}
        onRotated={rotated}
        toast={toast}
        now={live ? realNow : undefined}
        make={live ? (h) => tokensApi.rotate(ws, sidOf(rotFor), h).then((r) => ({ token: r.token, fp: fpShort(r.fingerprint) })) : undefined}
      />
      <RevokeDialog
        account={accounts.find((s) => s.id === revFor)}
        open={revId != null}
        onClose={() => setRevId(null)}
        onRevoked={revoked}
        toast={toast}
        remove={live ? (typed) => tokensApi.revoke(ws, sidOf(revFor), typed) : undefined}
      />
      <NewDialog
        open={newOpen}
        onClose={() => setNewOpen(false)}
        existing={accounts.map((s) => s.id)}
        onCreated={created}
        toast={toast}
        now={live ? realNow : undefined}
        choices={choices}
        create={live ? (b) => tokensApi.create(ws, b).then((r) => ({ token: r.token, fp: fpShort(r.fingerprint), account: toAccount(r.account as ApiAccount, colour) })) : undefined}
      />
      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
