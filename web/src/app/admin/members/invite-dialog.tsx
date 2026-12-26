// The invite dialog: paste addresses (each checked as you go), pick a role
// and groups, and see what the seats will cost before anything is sent.
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Dialog } from '@/app/ui-kit/dialog'
import { POOL, money, type OrgRole } from '@/app/org/data'
import { short } from '@/app/org/api'
import { prorated, useMembersCtx } from './members-ctx'
import { type PGroup, type PInvite, type Person } from './members.data'
import { Arrow, Info, X } from './icons'

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i
type Kind = 'ok' | 'warn' | 'bad'
interface Tok {
  e: string
  k: Kind
  why: string
}

export interface InviteResult {
  role: OrgRole
  groups: string[]
  fresh: string[]
  again: string[]
}

const ROLE_PICK: [OrgRole, string][] = [
  ['Member', 'Starts tasks and opens pull requests in their groups.'],
  ['Admin', 'Also manages people, groups, policies and sign-in.'],
  ['Viewer', "Reads tasks and reviews. Can't start agents."],
]

export function InviteDialog({
  pre,
  members,
  invites,
  groups,
  onClose,
  onSend,
}: {
  pre: string[]
  members: Person[]
  invites: PInvite[]
  groups: PGroup[]
  onClose: () => void
  onSend: (r: InviteResult) => void
}) {
  const WORKSPACE = useMembersCtx()
  const domain = '@' + WORKSPACE.domain
  const [raw, setRaw] = useState<string[]>(() => add([], pre.join(' ')))
  const [text, setText] = useState('')
  const [role, setRole] = useState<OrgRole>('Member')
  const [picked, setPicked] = useState<string[]>([])
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const t = setTimeout(() => input.current?.focus(), 30)
    return () => clearTimeout(t)
  }, [])

  // Each address, checked against the members, the pending invites, the list itself and the domain.
  const toks: Tok[] = raw.map((e) => {
    const [k, why]: [Kind, string] = !EMAIL.test(e)
      ? ['bad', 'not an email']
      : members.some((m) => m.e === e)
        ? ['bad', 'already a member']
        : raw.filter((x) => x === e).length > 1
          ? ['bad', 'listed twice']
          : invites.some((i) => i.e === e && i.st === 'pending')
            ? ['warn', 'invited already']
            : !e.endsWith(domain)
              ? ['warn', 'outside your domain']
              : ['ok', '']
    return { e, k, why }
  })
  const good = toks.filter((t) => t.k === 'ok' || t.why === 'outside your domain')
  const bad = toks.filter((t) => t.k === 'bad')
  const re = toks.filter((t) => t.why === 'invited already')
  const ext = toks.filter((t) => t.why === 'outside your domain')

  const cur = members.length
  const p = invites.filter((i) => i.st === 'pending').length
  const n = good.length
  const PRICE = WORKSPACE.price
  const then = (cur + p + n) * PRICE
  const { amount: pr, month } = prorated(PRICE)
  const groupsOk = picked.length > 0
  const sendable = n + re.length
  const repos = [...new Set(groups.filter((g) => picked.includes(g.id)).flatMap((g) => g.repos))]

  const take = (s: string) => {
    if (s.trim()) setRaw((r) => add(r, s))
  }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (['Enter', ',', ' ', 'Tab', ';'].includes(e.key) && text.trim()) {
      e.preventDefault()
      take(text)
      setText('')
    } else if (e.key === 'Enter') e.preventDefault()
    if (e.key === 'Backspace' && !text && raw.length) setRaw((r) => r.slice(0, -1))
  }
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault()
    take(e.clipboardData.getData('text'))
  }

  return (
    <Dialog
      open
      wide
      noValidate
      title={`Invite people to ${WORKSPACE.name}`}
      sub="Paste a list from a spreadsheet or an email thread. We pull out the addresses."
      left={!groupsOk && sendable ? 'Pick a group first.' : 'Invites expire after 7 days.'}
      onClose={onClose}
      onSubmit={(v) => {
        if (v !== 'send') return
        onSend({ role, groups: picked, fresh: good.map((t) => t.e), again: re.map((t) => t.e) })
      }}
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="send" disabled={!sendable || !groupsOk}>
            {sendable ? `Send ${sendable} invite${sendable === 1 ? '' : 's'}` : 'Send invites'}
          </button>
        </>
      }
    >
      <div className="fld">
        <span className="lb" id="emLab">
          Email addresses
        </span>
        <div className="tokf" onClick={() => input.current?.focus()}>
          {toks.map((t, i) => (
            <span key={i} className={'tok' + (t.k === 'ok' ? '' : ' ' + t.k)}>
              <span>{t.e}</span>
              {t.why && <em>{t.why}</em>}
              <button type="button" aria-label={`Remove ${t.e}`} onClick={() => setRaw((r) => r.filter((_, j) => j !== i))}>
                <X />
              </button>
            </span>
          ))}
          <input
            ref={input}
            type="text"
            aria-labelledby="emLab"
            placeholder={raw.length ? '' : `name${domain}, another${domain}`}
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={key}
            onPaste={paste}
            onBlur={() => {
              if (text.trim()) {
                take(text)
                setText('')
              }
            }}
          />
        </div>
        <div className="toknote">
          {toks.length ? (
            <>
              <span>
                <b>{good.length}</b>{` new seat${good.length === 1 ? '' : 's'}`}
              </span>
              {re.length > 0 && <span className="w">{`${re.length} will get a fresh link`}</span>}
              {ext.length > 0 && (
                <span className="w">{`${ext.length} outside ${WORKSPACE.domain} sign in with GitHub`}</span>
              )}
              {bad.length > 0 && (
                <span className="r">
                  {`${bad.length} can\u2019t be sent `}
                  <button type="button" style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 2 }} onClick={() => setRaw((r) => r.filter((e) => !bad.some((b) => b.e === e)))}>
                    remove
                  </button>
                </span>
              )}
            </>
          ) : (
            <span>Separate with commas, spaces or new lines.</span>
          )}
        </div>
      </div>
      <div className="fld">
        <span className="lb">Role</span>
        <div className="rolepick">
          {ROLE_PICK.map(([r, d]) => (
            <label key={r}>
              <input type="radio" name="irole" value={r} checked={role === r} onChange={() => setRole(r)} />
              <b>{r}</b>
              <small>{d}</small>
            </label>
          ))}
        </div>
      </div>
      <div className="fld">
        <span className="lb">
          Groups{' '}
          <span className="muted" style={{ fontWeight: 400 }}>
            · the repositories their agents can open
          </span>
        </span>
        <div className="gpick">
          {groups.map((g) => (
            <button key={g.id} type="button" aria-pressed={picked.includes(g.id)} onClick={() => setPicked((ps) => (ps.includes(g.id) ? ps.filter((x) => x !== g.id) : [...ps, g.id]))}>
              <i style={{ background: g.c }} />
              {g.n}
            </button>
          ))}
        </div>
        <span className="hint">
          {repos.length ? (
            <>
              Their agents can open{' '}
              {repos.map((r, i) => (
                <span key={r}>
                  {i > 0 && ', '}
                  <code>{short(r)}</code>
                </span>
              ))}
              .
            </>
          ) : (
            'Pick at least one group.'
          )}
        </span>
      </div>
      <div className="cost" aria-live="polite">
        <div className="ch">
          <span>Seats if everyone accepts</span>
          <b>{`${cur} + ${p} pending${n ? ' + ' + n + ' new' : ''}`}</b>
        </div>
        <div className="sdots" aria-hidden>
          {Array.from({ length: cur }, (_, i) => (
            <i key={'c' + i} />
          ))}
          {Array.from({ length: p }, (_, i) => (
            <i key={'p' + i} className="pend" />
          ))}
          {Array.from({ length: Math.min(n, 120) }, (_, i) => (
            <i key={'n' + i} className="new" />
          ))}
        </div>
        <div className="eq">
          <div>
            <small>Today</small>
            <b>{money(cur * PRICE)}</b>
            <small>a month</small>
          </div>
          <Arrow className="arr" />
          <div>
            <small>When all accept</small>
            {/* A new key restarts the bump each time the total changes. */}
            <b key={then} className="bump">
              {money(then)}
            </b>
            <small>{`a month · ${WORKSPACE.plan}, $${PRICE} a seat`}</small>
          </div>
        </div>
        <div className="fine">
          <Info />
          <span>
            {n
              ? `Nothing is charged when you send. Each of the ${n} who accept${n === 1 ? 's' : ''} adds a prorated $${pr} for the rest of ${month}, then $${PRICE} a month, and 250 hours to the shared pool (${(cur * POOL).toLocaleString()} \u2192 ${((cur + p + n) * POOL).toLocaleString()} if all ${p ? 'pending and new ' : ''}invites are accepted).`
              : `Nothing is charged when you send. Each person who accepts adds a prorated $${pr} for the rest of ${month} and 250 hours to the shared pool.`}
          </span>
        </div>
      </div>
    </Dialog>
  )
}

/** Pull the addresses out of pasted text and add the new ones (bad ones stay, so they can be shown). */
function add(list: string[], text: string) {
  const found = text
    .split(/[\s,;]+/)
    .map((s) => s.replace(/^[<"'(]+|[>"')]+$/g, '').toLowerCase())
    .filter(Boolean)
  const out = [...list]
  for (const e of found) if (!out.includes(e) || !EMAIL.test(e)) out.push(e)
  return out
}
