// The Pending invites tab: each invite with its role, groups, who sent it and
// its status, and copy link / resend / fix / revoke.
import { Avatar } from '@/app/ui-kit/avatar'
import { cx } from '@/app/ui-kit/cx'
import type { GroupMap, PInvite } from './members.data'
import { LinkIcon } from './icons'
import { GroupTag, RoleMark } from './people'

export type InviteAction = 'copy' | 'resend' | 'fix' | 'revoke'

export function InvitesPanel({
  view,
  invites,
  gm,
  gone,
  resending,
  onAction,
  onResendAll,
}: {
  view: string
  invites: PInvite[]
  gm: GroupMap
  /** The invite fading out while it is revoked. */
  gone: number | null
  resending: boolean
  onAction: (k: number, a: InviteAction) => void
  onResendAll: () => void
}) {
  return (
    <>
      <div className="tools">
        <span className="muted" style={{ fontSize: 13 }}>
          Invites last 7 days. A seat is billed only when someone accepts.
        </span>
        <span className="sp" style={{ flex: 1 }} />
        <button type="button" className="btn sm" disabled={resending} onClick={onResendAll}>
          {resending ? (
            <>
              <span className="spin" />
              Sending
            </>
          ) : (
            'Resend all pending'
          )}
        </button>
      </div>
      <div className="card">
        <div className="it-h">
          <span>Email</span>
          <span className="c-role">Role</span>
          <span className="c-gr">Groups</span>
          <span className="c-by">Invited by</span>
          <span className="c-st">Status</span>
          <span />
        </div>
        <div>
          {view === 'loading' ? (
            <div className="empty">
              <span className="spin" />
            </div>
          ) : invites.length ? (
            invites.map((i, k) => (
              <div className={cx('ir', gone === k && 'gone')} key={i.e + k}>
                <span>
                  <span className="em">{i.e}</span>
                  <small>
                    {i.st === 'bounced' ? (
                      <button type="button" className="fix" onClick={() => onAction(k, 'fix')}>
                        Did you mean kirana.example? Fix and resend
                      </button>
                    ) : i.ext ? (
                      'Outside your domain · signs in with GitHub'
                    ) : (
                      'Sent ' + i.sent
                    )}
                  </small>
                </span>
                <span className="c-role">
                  <RoleMark role={i.role} />
                </span>
                <span className="c-gr grps">
                  {i.groups.map((g) => (
                    <GroupTag key={g} id={g} gm={gm} />
                  ))}
                </span>
                <span className="c-by who" style={{ fontSize: 13 }}>
                  <Avatar name={i.by} size="sm" />
                  {i.by.split(' ')[0]}
                </span>
                <span className="c-st">
                  {i.st === 'pending' ? (
                    <span className={cx('tag', /tomorrow/.test(i.exp) && 'warn')}>
                      <i />
                      {i.exp}
                    </span>
                  ) : i.st === 'bounced' ? (
                    <span className="tag red">
                      <i />
                      Bounced
                    </span>
                  ) : (
                    <span className="tag">
                      <i />
                      {i.exp}
                    </span>
                  )}
                </span>
                <span className="ra">
                  {i.st === 'pending' && (
                    <>
                      <button type="button" className="iconbtn" aria-label="Copy invite link" title="Copy invite link" onClick={() => onAction(k, 'copy')}>
                        <LinkIcon />
                      </button>
                      <button type="button" className="btn sm ghost" onClick={() => onAction(k, 'resend')}>
                        Resend
                      </button>
                    </>
                  )}
                  {i.st === 'expired' && (
                    <button type="button" className="btn sm" onClick={() => onAction(k, 'resend')}>
                      Send again
                    </button>
                  )}
                  <button type="button" className="btn sm ghost red" aria-label={`Revoke invite for ${i.e}`} onClick={() => onAction(k, 'revoke')}>
                    Revoke
                  </button>
                </span>
              </div>
            ))
          ) : (
            <div className="empty">No invites waiting. Everyone you asked has joined.</div>
          )}
        </div>
      </div>
    </>
  )
}
