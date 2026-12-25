// The rule list: every rule as a sentence, with the changeable words as
// buttons (tokens). Dashed tokens come from the workspace; a dot marks an
// unsaved change; a warm token is a risky choice.
import { Link } from '@tanstack/react-router'
import { cx } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { CATS, GBN, GSIZE, RULES, type Policy, type Rule, type RuleId, type Val } from './policies.data'
import { isSet, own, scopeVal, valLabel } from './policies.logic'
import { ICON, RichText, Skel } from './bits'

export interface EdTarget {
  rule: RuleId
  repo?: string
}

interface ListProps {
  pol: Policy
  scope: string
  dirty: Record<string, true>
  ed: EdTarget | null
  hl: boolean
  onToken: (t: EdTarget) => void
  onReset: (id: RuleId) => void
}

/** The skeleton while a scope loads. */
export function RulesSkeleton() {
  return (
    <>
      {['Models', 'Capacity', 'Repositories'].map((c) => (
        <div className="cat" key={c}>
          <h3>{c}</h3>
          <div className="card">
            {[0, 1].map((i) => (
              <div className="ruleskel" key={i}>
                <Skel h={14} w="78%" />
                <Skel h={11} w="46%" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}

/** The line under the scope tabs. */
export function ScopeNote({ pol, scope, solo }: { pol: Policy; scope: string; solo: boolean }) {
  if (solo)
    return (
      <div className="scopenote">
        Applies to everyone in the workspace. That’s just you for now. Add groups on{' '}
        <Link to={route('/admin/members')} style={{ textDecoration: 'underline' }}>
          Members
        </Link>{' '}
        to give each team its own rules.
      </div>
    )
  if (scope === 'Workspace') return <div className="scopenote">Applies to all 48 members. Groups can narrow these rules, never widen them.</div>
  const owned = RULES.filter((r) => own(pol, scope, r.id)).length
  return (
    <div className="scopenote">
      {GSIZE[scope]} members · led by {GBN[scope]!.lead}. {owned ? `${owned} rule${owned > 1 ? 's' : ''} narrowed here. Dashed words come from the workspace.` : ''}
    </div>
  )
}

export function RuleList({ pol, scope, dirty, ed, hl, onToken, onReset }: ListProps) {
  const ws = scope === 'Workspace'
  const owned = ws ? 0 : RULES.filter((r) => own(pol, scope, r.id)).length
  const token = (r: Rule, v: Val | undefined, inh: boolean, repo?: string) => (
    <Token key={repo} r={r} v={v} inh={inh} repo={repo} scope={scope} pol={pol} dirty={!!dirty[scope + '.' + r.id]} open={ed?.rule === r.id && ed.repo === repo} onClick={() => onToken({ rule: r.id, repo })} />
  )
  return (
    <div className="rules">
      {!ws && !owned && (
        <div className="banner">
          <span className="ic">{ICON.shield}</span>
          <span>
            <b>{scope} follows every workspace rule.</b>
            <br />
            Click any dashed word below to narrow it just for {scope}.
          </span>
        </div>
      )}
      {CATS.map((c) => (
        <div className="cat" key={c}>
          <h3>{c}</h3>
          <div className="card">
            {RULES.filter((x) => x.cat === c).map((r) => {
              if (r.type === 'fixed')
                return (
                  <div className="rule locked" key={r.id}>
                    <div className="sent">{r.s}</div>
                    <div className="meta">
                      <span className="tag">{ICON.lock}Always on</span>
                    </div>
                    <div className="hint">
                      <RichText r={r.hint!} />
                    </div>
                  </div>
                )
              let sent
              if (r.type === 'review') {
                sent = ws ? (
                  <>
                    After the Reviewer agent, a person signs off before a pull request opens.
                    <span className="rlines">
                      {(pol.WS.repos as string[]).map((rp) => [
                        <span className="rn" key={rp + 'n'}>
                          {rp}
                        </span>,
                        <span key={rp}>needs {token(r, pol.RV[rp], false, rp)}</span>,
                      ])}
                    </span>
                  </>
                ) : (
                  <>
                    Pull requests from {scope} need at least {token(r, pol.GP[scope]?.review, !own(pol, scope, 'review'))}.
                  </>
                )
              } else {
                let s = ws && r.sw ? r.sw : r.s!
                if (!ws && r.id === 'groupTasks') s = `${scope} may run up to {v} at once, shared by its members.`
                if (!ws && r.id === 'repos') s = `${scope} may work in {v}.`
                const [a, b] = s.split('{v}')
                sent = (
                  <>
                    {a}
                    {token(r, scopeVal(pol, scope, r.id), !ws && !own(pol, scope, r.id))}
                    {b}
                  </>
                )
              }
              let meta = null
              if (!ws)
                meta = !own(pol, scope, r.id) ? (
                  <span className="tag">From workspace</span>
                ) : (
                  <>
                    <span className="tag blue">
                      <i />
                      Narrowed
                    </span>
                    <button type="button" className="reset" onClick={() => onReset(r.id)}>
                      Reset
                    </button>
                  </>
                )
              else if (r.type === 'review') {
                const n = (pol.WS.repos as string[]).filter((rp) => pol.RV[rp] === 'none').length
                meta = n ? (
                  <span className="tag warn">
                    <i />
                    {n} without review
                  </span>
                ) : (
                  <span className="tag ok">
                    <i />
                    All reviewed
                  </span>
                )
              }
              return (
                <div className={cx('rule', hl && r.id === 'review' && 'hl')} data-rule={r.id} key={r.id}>
                  <div className="sent">{sent}</div>
                  <div className="meta">{meta}</div>
                  {r.hint && (
                    <div className="hint">
                      <RichText r={r.hint} />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

function Token({ r, v, inh, repo, scope, pol, dirty, open, onClick }: { r: Rule; v: Val | undefined; inh: boolean; repo?: string; scope: string; pol: Policy; dirty: boolean; open: boolean; onClick: () => void }) {
  let inner
  if (isSet(r)) {
    const vals = (v as string[]) ?? []
    const locked = r.id === 'protected' && scope !== 'Workspace' ? (pol.WS.protected as string[]) : []
    inner = (
      <>
        {vals.slice(0, 3).map((x) => (
          <span className={cx('pill', locked.includes(x) && 'lk')} key={x}>
            {locked.includes(x) && ICON.lock}
            {r.mono ? <span className="mono">{x}</span> : x}
          </span>
        ))}
        {vals.length > 3 && <span className="more">+{vals.length - 3} more</span>}
        {!vals.length && <span className="more">nothing</span>}
      </>
    )
  } else inner = valLabel(r, v)
  return (
    <button
      type="button"
      className={cx('tk', inh && 'inh', r.id === 'review' && v === 'none' && 'risk', dirty && 'dirty')}
      data-r={r.id}
      data-repo={repo}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`${r.name}${repo ? ' in ' + repo : ''}: ${valLabel(r, v)}. Change`}
      onClick={onClick}
    >
      {inner}
    </button>
  )
}
