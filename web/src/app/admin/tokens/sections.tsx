// The API tokens page's smaller sections: the summary strip, the stale-key
// banner, the three rules, and the Loading, No accounts and Error states.
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { route } from '@/app/org/routes'
import type { ServiceAccount } from './tokens.data'

const ul = { textDecoration: 'underline', textUnderlineOffset: 3 } as const

export function Strip({ accounts, quietPersonal }: { accounts: ServiceAccount[]; quietPersonal: number }) {
  const toks = accounts.reduce((a, s) => a + s.tokens.length, 0)
  const ending = accounts.filter((s) => s.left <= 14).sort((a, b) => a.left - b.left)
  const soon = ending.length
  const stale = accounts.filter((s) => s.st === 'off').length
  return (
    <div className="strip">
      <div className="st">
        <small>Service accounts</small>
        <b>{accounts.length}</b>
        <span>owned by {new Set(accounts.map((s) => s.g)).size} groups</span>
      </div>
      <div className="st">
        <small>Live tokens</small>
        <b>{toks}</b>
        <span>{accounts.filter((s) => s.tokens.some((t) => t.st === 'grace')).length} in a rotation overlap</span>
      </div>
      <div className={'st' + (soon ? ' warn' : '')}>
        <small>Ending in 14 days</small>
        <b>{soon}</b>
        <span>{soon ? `${ending[0]!.id} on ${ending[0]!.ends.replace(/, \d{4}$/, '')}` : 'Nothing ends soon'}</span>
      </div>
      <div className={'st' + (stale || quietPersonal ? ' warn' : '')}>
        <small>Quiet for 30+ days</small>
        <b>
          {stale} <em>+ {quietPersonal} personal</em>
        </b>
        <span>{stale || quietPersonal ? 'Worth a look' : 'All in use'}</span>
      </div>
    </div>
  )
}

export function StaleBanner({ account, onLook, onRevoke }: { account: ServiceAccount; onLook: () => void; onRevoke: () => void }) {
  return (
    <div className="banner mt">
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
        <circle cx="8" cy="8" r="6" />
        <path d="M8 4.8V8l2 1.4" />
      </svg>
      <div className="tx">
        <b>
          {account.id} hasn't been used in {account.quiet ?? 41} days
        </b>
        <small>
          A key nobody uses is a key nobody would notice leaking. It can still {account.scopes.includes('start') ? 'start tasks' : 'read tasks'} in <code className="repo">{account.repos[0]}</code>.
        </small>
      </div>
      <button type="button" className="btn sm" onClick={onLook}>
        Look at it
      </button>
      <button type="button" className="btn sm red" onClick={onRevoke}>
        Revoke
      </button>
    </div>
  )
}

export function Rules() {
  return (
    <div className="rules mt">
      <div>
        <span className="ri">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z" />
            <circle cx="8" cy="8" r="1.6" />
          </svg>
        </span>
        <span>
          <b>Shown once, then sealed</b>
          <small>We keep a fingerprint, never the token. Lose it and you rotate; nobody here can read it back.</small>
        </span>
      </div>
      <div>
        <span className="ri">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <circle cx="5" cy="4" r="1.6" />
            <circle cx="5" cy="12" r="1.6" />
            <path d="M5 5.6v4.8" />
            <path d="M11 6v6" strokeDasharray="1.6 1.6" />
            <circle cx="11" cy="4" r="1.6" />
          </svg>
        </span>
        <span>
          <b>A person still opens the pull request</b>
          <small>A service account can start and follow tasks. It can never open a pull request or push.</small>
        </span>
      </div>
      <div>
        <span className="ri">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <rect x="2.5" y="3" width="11" height="10.5" rx="2" />
            <path d="M2.5 6.5h11M5.5 1.8v2.4M10.5 1.8v2.4" />
          </svg>
        </span>
        <span>
          <b>Every key ends</b>
          <small>
            Your{' '}
            <Link to={route('/admin/policies')} style={ul}>
              policy
            </Link>{' '}
            caps tokens at one year. We remind the owner 14 days before.
          </small>
        </span>
      </div>
    </div>
  )
}

const SK = { height: 62, borderRadius: 14 }
export function Loading() {
  return (
    <div>
      <div className="strip">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="st sk" style={{ height: 86 }} />
        ))}
      </div>
      <div className="sagrid mt">
        <div className="salist">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="sk" style={SK} />
          ))}
        </div>
        <div className="sk" style={{ height: 520, borderRadius: 16 }} />
      </div>
    </div>
  )
}

export function Empty({ onNew, ws = 'Kirana Labs' }: { onNew: () => void; ws?: string }) {
  return (
    <div>
      <div className="zero">
        <svg className="env" viewBox="0 0 92 64" fill="none" aria-hidden>
          <rect x="6" y="10" width="80" height="48" rx="9" fill="var(--card)" stroke="var(--line2)" strokeWidth="1.5" />
          <path d="M8 14l38 24 38-24" stroke="var(--line2)" strokeWidth="1.5" />
          <circle cx="46" cy="40" r="11" fill="var(--bg)" stroke="var(--faint)" strokeWidth="1.5" />
          <rect x="41" y="38" width="10" height="7.5" rx="1.8" stroke="var(--soft)" strokeWidth="1.4" />
          <path d="M43 38v-2a3 3 0 016 0v2" stroke="var(--soft)" strokeWidth="1.4" />
        </svg>
        <b>No keys that aren't people, yet</b>
        <p>Right now every task in {ws} is started by a person. When your CI or a script needs to start tasks, give it its own account here instead of someone's personal token, so it never leaves with them.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 6 }}>
          <button type="button" className="btn pri" onClick={onNew}>
            Create the first service account
          </button>
          <Link className="btn" to={route('/docs')}>
            How CI starts a task
          </Link>
        </div>
      </div>
      <div className="blk mt">
        <h2>Personal API tokens</h2>
        <div className="card">
          <div className="empty">
            Nobody has made a personal token. People can make one in{' '}
            <Link to={route('/settings')} style={{ textDecoration: 'underline' }}>
              their settings
            </Link>
            , and it shows here.
          </div>
        </div>
      </div>
    </div>
  )
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <div>
      <div className="errbox">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
          <path d="M8 2l6.5 11.5h-13z" />
          <path d="M8 6.5v3M8 11.6v.1" />
        </svg>
        <span>We couldn't load your service accounts. Every token keeps working as before; only this page is out of date.</span>
        <span className="sp" />
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            setBusy(true)
            setTimeout(onRetry, 800)
          }}
        >
          {busy ? (
            <>
              <span className="spin" />
              Loading
            </>
          ) : (
            'Try again'
          )}
        </button>
      </div>
      <div className="sagrid mt" style={{ opacity: 0.45, pointerEvents: 'none' }} aria-hidden>
        <div className="salist">
          <div className="sa">
            <span className="bot idle">ci</span>
            <span>
              <b>ci-bot</b>
              <small>Last known · 2h ago</small>
            </span>
          </div>
          <div className="sa">
            <span className="bot idle">rb</span>
            <span>
              <b>release-bot</b>
              <small>Last known · 2h ago</small>
            </span>
          </div>
        </div>
        <div className="det">
          <div className="empty">Details show once we reconnect.</div>
        </div>
      </div>
    </div>
  )
}
