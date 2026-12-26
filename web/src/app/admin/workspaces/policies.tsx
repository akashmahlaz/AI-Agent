// Company policies: the ten rules every workspace inherits, who follows
// each one, and what workspaces may do with it.
import { Link } from '@tanstack/react-router'
import { route } from '@/app/org/routes'
import { Tag } from '@/app/ui-kit/chips'
import { ArrowRight, RichText, Square } from './bits'
import { MODE_OPTIONS, RULES, short, type Mode, type RuleKey, type Workspace } from './workspaces.data'

export function CompanyPolicies({
  wss,
  modes,
  one,
  loading,
  onMode,
  ent = 'Kirana Group',
}: {
  ent?: string
  wss: Workspace[]
  modes: Record<RuleKey, Mode>
  /** The account holds one workspace (Kirana Labs). */
  one?: boolean
  loading?: boolean
  onMode: (k: RuleKey, m: Mode) => void
}) {
  const layer = one ? [wss[0]!] : wss
  return (
    <div className="blk mt" id="policies">
      <h2>
        Company policies <small>Every workspace inherits these</small>
        <span className="sp" />
        <Link className="btn sm" to={route('/admin/policies')}>
          Workspace policies
        </Link>
      </h2>
      <div className="card">
        <div className="inh">
          <div className="arrow">
            <span>
              <b style={{ fontWeight: 500, color: 'var(--ink)' }}>{ent}</b>
            </span>
            <ArrowRight />
            <span>
              {!loading &&
                layer.map((w) => (
                  <span key={w.id}>
                    <Square w={w} />
                    {short(w.n)}
                  </span>
                ))}
            </span>
            <ArrowRight />
            <span>groups</span>
            <ArrowRight />
            <span>people</span>
          </div>
          <span style={{ marginLeft: 'auto', color: 'var(--faint)' }}>Each layer can only narrow the one above it, unless a rule says otherwise.</span>
        </div>
        {loading ? (
          <div style={{ padding: '8px 0' }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="sk sk-row" style={{ height: 48 }} />
            ))}
          </div>
        ) : (
          <div>
            {RULES.map((r, i) => {
              const src = one ? [] : wss
              const diff = src.filter((w) => w.d[r.k])
              const up = diff.filter((w) => w.d[r.k]!.dir === 'up')
              const names = (l: Workspace[]) => l.map((w) => short(w.n)).join(', ')
              return (
                <div key={r.k} className="pol">
                  <span className="pn">{i + 1}</span>
                  <div className="ps">
                    <RichText r={r.s} />
                    <small>{r.h}</small>
                  </div>
                  <span className="fol">
                    {up.length ? (
                      <Tag tone="warn" dot>
                        {names(up)} looser
                      </Tag>
                    ) : diff.length ? (
                      <Tag tone="blue">
                        {names(diff)} {diff.every((w) => w.d[r.k]!.dir === 'down') ? 'stricter' : 'changed'}
                      </Tag>
                    ) : (
                      <Tag tone="ok" dot>
                        {layer.length > 1 ? `All ${layer.length} follow` : `${layer[0]?.n ?? 'Kirana Labs'} follows`}
                      </Tag>
                    )}
                  </span>
                  <span className="md">
                    <select className="sel" aria-label="What workspaces may do with this rule" value={modes[r.k]} onChange={(e) => onMode(r.k, e.target.value as Mode)}>
                      {(Object.keys(MODE_OPTIONS) as Mode[]).map((k) => (
                        <option key={k} value={k}>
                          {MODE_OPTIONS[k]}
                        </option>
                      ))}
                    </select>
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
