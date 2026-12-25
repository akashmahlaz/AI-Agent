// Recent activity: the latest audit events, by people and by Okta.
import { Link } from '@tanstack/react-router'
import { Avatar, initials } from '@/app/ui-kit/avatar'
import { cx } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import type { AuditEvent, Bit } from './overview.data'

const SYSTEM = new Set(['SCIM', 'SSO'])

function Sentence({ bits }: { bits: Bit[] }) {
  return bits.map((p, i) => (typeof p === 'string' ? p : 'b' in p ? <b key={i}>{p.b}</b> : <code key={i}>{p.code}</code>))
}

/** `events` null shows the loading skeleton. */
export function Events({ events }: { events: AuditEvent[] | null }) {
  return (
    <div className="blk">
      <h2>
        Recent activity
        <span className="sp" />
        <Link className="btn sm ghost" to={route('/admin/audit')}>
          Open audit log
        </Link>
      </h2>
      <div className={cx('card', !events && 'sk')}>
        {!events && <div style={{ height: 420 }} />}
        {events?.map((e, i) => (
          <div key={i} className="ev">
            {SYSTEM.has(e.who) ? (
              <span className="sys">{e.who}</span>
            ) : e.plain ? (
              <span className="av" aria-hidden>
                {initials(e.who)}
              </span>
            ) : (
              <Avatar name={e.who} />
            )}
            <p>
              <b>{SYSTEM.has(e.who) ? 'Okta' : e.who}</b> <Sentence bits={e.what} />
              <span className="kind">{e.kind}</span>
            </p>
            <small>{e.t}</small>
          </div>
        ))}
      </div>
    </div>
  )
}
