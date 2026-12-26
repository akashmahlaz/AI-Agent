// "Needs you": invites, policy warnings and sign-in problems for an admin.
// Resend and Snooze clear an item (with a toast). Live, the invites are the
// workspace's pending ones and Resend all sends them again.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { NEED_INVITES } from './overview.data'

export type NeedId = 'inv' | 'net' | 'rev' | 'sso'
export const ALL_NEEDS: NeedId[] = ['inv', 'net', 'rev', 'sso']

const Warn = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.6v.1" />
  </svg>
)
const LockIc = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)

/**
 * The page remounts this (a new `key`) whenever a preview state redraws it,
 * which brings every item back as it was. `items` is what is still open; `count` is the number beside the heading
 * (the design leaves it as it was while loading). `sk` is the loading look.
 */
export function Needs({
  items,
  count,
  sk,
  onDismiss,
  invites = NEED_INVITES,
  onResend,
  live,
  onSnooze,
}: {
  /** Live: what the server found for each item. */
  live?: { net?: { repo: string; host: string }; rev?: { repos: string[] }; sso?: { count: number; provider: string | null } }
  /** Live: snoozes an item for every admin, for a week. */
  onSnooze?: (id: NeedId) => Promise<void>
  items: NeedId[]
  count: string
  sk: boolean
  onDismiss: (id: NeedId, msg: string) => void
  /** Pending invites: [email, where, expires soon]. */
  invites?: [string, string, boolean][]
  /** Live: sends every pending invite again, giving back how many. */
  onResend?: () => Promise<number>
}) {
  const [gone, setGone] = useState<NeedId[]>([])
  const [sending, setSending] = useState(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  const dismiss = (id: NeedId, msg: string) => {
    setGone((g) => [...g, id])
    timers.current.push(setTimeout(() => onDismiss(id, msg), 300))
  }
  const snooze = (id: NeedId) => {
    if (!onSnooze) return dismiss(id, 'Snoozed for a week. It stays in the policies page.')
    onSnooze(id).then(
      () => dismiss(id, 'Snoozed for a week. It stays in the policies page.'),
      () => onDismiss(id, 'Couldn\u2019t snooze it. Try again.'),
    )
  }
  const codes = (l: string[]) => l.map((r, i) => (
    <span key={r}>
      {i ? (i === l.length - 1 ? ' and ' : ', ') : ''}
      <span className="mono">{r}</span>
    </span>
  ))
  const cls = (id: NeedId) => cx('need', gone.includes(id) && 'gone')
  return (
    <div className="blk">
      <h2>
        Needs you <small>{count}</small>
        <span className="sp" />
      </h2>
      <div className={cx('card', sk && 'sk')}>
        {items.length === 0 && (
          <div className="allclear">
            <span className="allring">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M3.5 8.5l3 3 6-7" />
              </svg>
            </span>
            <b>Nothing needs you right now</b>
            <small>Invites, policy warnings and sign-in problems land here when they come up.</small>
          </div>
        )}
        {items.includes('inv') && (
          <div className={cls('inv')}>
            <span className="ni b">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <rect x="2" y="3.5" width="12" height="9" rx="2" />
                <path d="M2.5 4.5L8 9l5.5-4.5" />
              </svg>
            </span>
            <div>
              <b>{`${invites.length} ${invites.length === 1 ? 'invite' : 'invites'} waiting for an answer`}</b>
              <p>Seats bill only once someone accepts.</p>
              <div className="invs">
                {invites.map(([e, where, soon]) => (
                  <div key={e} className="inv">
                    <span className="mono">{e}</span>
                    {soon ? <span className="tag warn">{where}</span> : <span>{where}</span>}
                  </div>
                ))}
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn sm"
                disabled={sending}
                onClick={() => {
                  setSending(true)
                  if (onResend) {
                    onResend().then(
                      (n) => dismiss('inv', `Sent ${n} ${n === 1 ? 'invite' : 'invites'} again. Each link is good for 7 more days.`),
                      () => setSending(false),
                    )
                    return
                  }
                  timers.current.push(setTimeout(() => dismiss('inv', 'Sent 3 invites again. Each link is good for 7 more days.'), 900))
                }}
              >
                {sending ? (
                  <>
                    <span className="spin" />
                    Sending
                  </>
                ) : (
                  'Resend all'
                )}
              </button>
              <Link className="btn sm ghost" to={route('/admin/members')} hash="invites">
                Open
              </Link>
            </div>
          </div>
        )}
        {items.includes('net') && (
          <div className={cls('net')}>
            <span className="ni w">
              <Warn />
            </span>
            <div>
              <b>
                {live?.net?.repo ?? 'data-pipelines'} can reach <span className="mono">{live?.net?.host ?? '*.amazonaws.com'}</span>
              </b>
              <p>{live?.net ? 'A wildcard lets agents call every host under it during setup. Narrow it to the ones the setup needs.' : 'A wildcard lets agents call every AWS endpoint during setup. Narrow it to the two buckets the pipelines read.'}</p>
            </div>
            <div className="acts">
              <Link className="btn sm" to={route('/environments')}>
                Narrow it
              </Link>
              <button type="button" className="btn sm ghost" onClick={() => snooze('net')}>
                Snooze
              </button>
            </div>
          </div>
        )}
        {items.includes('rev') && (
          <div className={cls('rev')}>
            <span className="ni w">
              <Warn />
            </span>
            <div>
              <b>{live?.rev ? `${live.rev.repos.length} ${live.rev.repos.length === 1 ? 'repository skips' : 'repositories skip'} the human approval step` : '2 repositories skip the human approval step'}</b>
              <p>
                {codes(live?.rev?.repos ?? ['design-system', 'data-pipelines'])} let anyone open a pull request without a second person signing off.
              </p>
            </div>
            <div className="acts">
              <Link className="btn sm" to={route('/admin/policies')}>
                Review policy
              </Link>
              <button type="button" className="btn sm ghost" onClick={() => snooze('rev')}>
                Snooze
              </button>
            </div>
          </div>
        )}
        {items.includes('sso') && (
          <div className={cls('sso')}>
            <span className="ni g">
              <LockIc />
            </span>
            <div>
              <b>{live?.sso ? `${live.sso.count} ${live.sso.count === 1 ? 'member still signs' : 'members still sign'} in around single sign-on` : '4 members still sign in with GitHub only'}</b>
              <p>{live?.sso ? 'Their last sign-in used a password, Google or GitHub. Ask them to sign in through your identity provider.' : 'Okta sign-in is required from January 6. They get a reminder email today.'}</p>
            </div>
            <div className="acts">
              <Link className="btn sm" to={route('/admin/sso')} hash="enforce">
                See who
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
