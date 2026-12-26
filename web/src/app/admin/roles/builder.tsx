// The builder card: the role's name and "Start from", the permissions by
// area (one switch each, risky ones marked), and the limits (when access
// ends, how they must sign in).
import type { RefObject } from 'react'
import { Link } from '@tanstack/react-router'
import { Switch } from '@/app/ui-kit/controls'
import { cx } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { AREAS, ENDS_OPTIONS, SIGN_OPTIONS, liveLabel, type Draft } from './roles.data'
import { AreaIcon, Lock } from './icons'

export function Builder({
  d,
  locked,
  nameRef,
  nameErr,
  placeholder,
  flash,
  onName,
  onFrom,
  onToggle,
  onEnds,
  onSign,
}: {
  d: Draft
  /** A built-in role: shown, not changeable. */
  locked: boolean
  nameRef: RefObject<HTMLInputElement | null>
  nameErr: string
  placeholder?: string
  /** Permissions that just changed (their row flashes). */
  flash: Set<string>
  onName: (v: string) => void
  onFrom: (role: string) => void
  onToggle: (k: string, on: boolean) => void
  onEnds: (days: number) => void
  onSign: (v: string) => void
}) {
  return (
    <div className="card">
      <div className="bhead">
        <div className="fld">
          <label htmlFor="rName">Role name</label>
          <input
            ref={nameRef}
            className={cx('inp nm', nameErr && 'bad')}
            id="rName"
            value={d.n}
            placeholder={placeholder}
            disabled={locked}
            autoComplete="off"
            aria-invalid={nameErr ? true : undefined}
            aria-describedby={nameErr ? 'rNameErr' : undefined}
            onChange={(e) => onName(e.target.value)}
          />
          {nameErr && (
            <span className="err" id="rNameErr">
              {nameErr}
            </span>
          )}
        </div>
        <div className="start">
          <label htmlFor="rFrom">Start from</label>
          <select className="sel" id="rFrom" value="" disabled={locked} onChange={(e) => e.target.value && onFrom(e.target.value)}>
            <option value="">Keep my choices</option>
            <option>Viewer</option>
            <option>Member</option>
            <option>Admin</option>
          </select>
        </div>
      </div>
      <div>
        {AREAS.map((a) => (
          <div className="area" key={a.id}>
            <div className="ahd">
              <span className="ic">
                <AreaIcon id={a.id} />
              </span>
              {a.n}
              <span className="ct">{`${a.p.filter((p) => d.p.includes(p.k)).length} of ${a.p.length}`}</span>
            </div>
            {a.p.map((p) => (
              <label className={cx('perm', flash.has(p.k) && 'flash')} key={p.k}>
                <span>
                  <b>
                    {p.l}
                    {p.r === 2 && <span className="risk">Wide reach</span>}
                  </b>
                  <small>{p.d}</small>
                </span>
                {p.r === 3 ? (
                  <span className="own">
                    <Lock />
                    Owner only
                  </span>
                ) : (
                  <Switch checked={d.p.includes(p.k)} disabled={locked} label={p.l} onChange={(on) => onToggle(p.k, on)} />
                )}
              </label>
            ))}
          </div>
        ))}
      </div>
      <div className="limits">
        <div className="fld">
          <label htmlFor="rEnds">Access ends</label>
          <select className="sel" id="rEnds" value={String(d.ends || 0)} onChange={(e) => onEnds(+e.target.value)}>
            {ENDS_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {liveLabel(l)}
              </option>
            ))}
          </select>
          <span className="hint">Useful for contractors. We email them and their lead a week before.</span>
        </div>
        <div className="fld">
          <label htmlFor="rSign">Must sign in with</label>
          <select className="sel" id="rSign" value={d.sign} onChange={(e) => onSign(e.target.value)}>
            {SIGN_OPTIONS.map((o) => (
              <option key={o} value={o}>
                {liveLabel(o)}
              </option>
            ))}
          </select>
          <span className="hint">
            Set by{' '}
            <Link to={route('/admin/sso')} style={{ textDecoration: 'underline' }}>
              single sign-on
            </Link>
            . GitHub sign-in suits outside contractors.
          </span>
        </div>
      </div>
    </div>
  )
}
