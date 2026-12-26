import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { route as to } from '@/app/org/routes'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { BLANK_MD, GEN_STEPS, MD_NOTE, POLICY, SUGGESTED_MD, type Custom, type MdState } from './agents.data'
import { parseMd } from './md'
import { Ag, Ags, Inline, type Mark } from './marks'

// The page's special moment: a repository's AGENTS.md beside what each agent
// reads from it. Hovering a rule lights the agents that read it; hovering an
// agent lights its rules. Saving opens a pull request (here, only on screen).

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms))
const LOCK = (
  <svg className="lk" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="1.6" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)
const CHECK = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

export function Rules({
  md,
  customs,
  agents,
  of,
  litAgent,
  lit,
  onRuleHover,
  onReaderHover,
  onSaved,
  onToast,
  propose,
}: {
  md: Record<string, { st: MdState; t: string }>
  customs: Custom[]
  /** Every agent, built in and custom, in order. */
  agents: Mark[]
  of: (k: string) => Mark | undefined
  litAgent: string | null
  lit: string[] | null
  onRuleHover: (keys: string[] | null) => void
  onReaderHover: (k: string | null) => void
  onSaved: (repo: string, text: string) => void
  onToast: (t: string) => void
  /** The live page: opens the real pull request with the new AGENTS.md. */
  propose?: (repo: string, text: string) => Promise<{ number: number | null; url: string }>
}) {
  const firstRepo = Object.keys(md)[0] ?? ''
  const [repo, setRepo] = useState(firstRepo)
  const [text, setText] = useState(md[firstRepo]?.t ?? '')
  // Pull requests opened from here this visit, by repository.
  const [prs, setPrs] = useState<Record<string, { number: number | null; url: string }>>({})
  const [shown, setShown] = useState(text)
  const [note, setNote] = useState<ReactNode>(MD_NOTE)
  const [empty, setEmpty] = useState(false)
  const [gen, setGen] = useState<{ i: number; done: boolean }[] | null>(null)
  const [saving, setSaving] = useState(false)
  const saved = md[repo]?.t ?? ''
  useEffect(() => setEmpty(!!propose && md[repo]?.st === 'none' && !md[repo]?.t), [propose, md, repo])

  // The preview follows the editor a moment later, as the design does.
  useEffect(() => {
    const t = setTimeout(() => setShown(text), 90)
    return () => clearTimeout(t)
  }, [text])
  const P = useMemo(() => parseMd(shown, repo, customs), [shown, repo, customs])

  const load = (k: string) => {
    if (text !== saved) onToast('Unsaved edits were discarded.')
    const m = md[k]!
    setRepo(k)
    setText(m.t)
    setShown(m.t)
    setEmpty(m.st === 'none' && !m.t)
    setGen(null)
    const pr = prs[k]
    setNote(
      m.st === 'draft' ? (
        <>
          A pull request with these rules is open:{' '}
          {pr ? (
            <a className="lnk" href={pr.url} target="_blank" rel="noreferrer">
              #{pr.number} Update AGENTS.md
            </a>
          ) : import.meta.env.DEV ? (
            <Link className="lnk" to={to('/review/sample')}>
              #433 Add AGENTS.md
            </Link>
          ) : (
            'on GitHub'
          )}
          . Agents use them once it is merged.
        </>
      ) : (
        MD_NOTE
      ),
    )
  }

  const suggest = async () => {
    if (propose) {
      // No reading of the repository yet: start from the outline.
      setEmpty(false)
      const t = `# ${repo}\n\n## All agents\n- \n`
      setText(t)
      setShown(t)
      setNote('Write the rules every agent follows here, then open a pull request.')
      return
    }
    const steps: { i: number; done: boolean }[] = []
    for (let i = 0; i < GEN_STEPS.length; i++) {
      steps.push({ i, done: false })
      setGen([...steps])
      await wait(560)
      steps[i] = { i, done: true }
      setGen([...steps])
    }
    await wait(250)
    setEmpty(false)
    setText(SUGGESTED_MD)
    setShown(SUGGESTED_MD)
    setNote('Suggested from pyproject.toml, the Makefile and review comments. Edit it, then open a pull request.')
  }

  const save = async () => {
    if (!/^\s*[-*]\s+\S/m.test(text)) {
      setNote(<span style={{ color: 'var(--del)' }}>Add at least one rule as a list item that starts with “- ”.</span>)
      return
    }
    setSaving(true)
    if (propose) {
      try {
        const pr = await propose(repo, text)
        setPrs((p) => ({ ...p, [repo]: pr }))
        onSaved(repo, text)
        setNote(
          <>
            <span style={{ color: 'var(--add)' }}>
              Opened{' '}
              <a className="lnk" href={pr.url} target="_blank" rel="noreferrer">
                #{pr.number} Update AGENTS.md
              </a>{' '}
              in {repo}.
            </span>{' '}
            Agents use the new rules once it is merged.
          </>,
        )
        onToast('Pull request opened. Nothing changes until it is merged.')
      } catch (e) {
        setNote(<span style={{ color: 'var(--del)' }}>{e instanceof Error ? e.message : 'Couldn’t open the pull request.'}</span>)
      } finally {
        setSaving(false)
      }
      return
    }
    await wait(1000)
    setSaving(false)
    onSaved(repo, text)
    const num = 437 + Math.floor(Math.random() * 9)
    setNote(
      <>
        <span style={{ color: 'var(--add)' }}>
          Opened{' '}
          <Link className="lnk" to={to('/review/sample')}>
            #{num} Update AGENTS.md
          </Link>{' '}
          in {repo}.
        </span>{' '}
        Agents use the new rules once it is merged.
      </>
    )
    onToast('Pull request opened. Nothing changes until it is merged.')
  }

  const dirty = text !== saved
  const st = md[repo]?.st ?? 'none'
  const ruleState = (readers: string[]) => (litAgent ? (readers.includes(litAgent) ? 'lit' : 'dim') : undefined)
  const who = (keys: string[]) => (
    <span className="who">
      {keys.map((k) => {
        const a = of(k)
        return a ? <Ag key={k} a={a} /> : null
      })}
    </span>
  )
  const readerState = (k: string) => (lit ? (lit.includes(k) ? 'lit' : 'dim') : undefined)

  return (
    <div className="card">
      <div className="rtabs" role="group" aria-label="Repository">
        {Object.entries(md).map(([k, v]) => (
          <button
            key={k}
            type="button"
            className="rtab"
            aria-pressed={k === repo}
            title={v.st === 'none' ? 'No AGENTS.md yet' : v.st === 'draft' ? 'A pull request with changes is open' : 'Matches main'}
            onClick={() => load(k)}
          >
            <i className={v.st === 'none' ? 'none' : v.st === 'draft' ? 'draft' : undefined} />
            {k}
          </button>
        ))}
      </div>
      {empty ? (
        <div className="emptybox" style={{ borderTop: '1px solid var(--line)' }}>
          <b>{repo} has no AGENTS.md yet</b>
          <p>
            Agents still follow the workspace policy, but they'll guess at this repository's habits. We can read it and suggest rules for you to edit.
          </p>
          {!gen ? (
            <div className="btns">
              <button type="button" className="btn pri" onClick={() => void suggest()}>
                Suggest rules
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setEmpty(false)
                  setText(BLANK_MD)
                  setShown(BLANK_MD)
                }}
              >
                Start blank
              </button>
            </div>
          ) : (
            <div className="gen">
              {gen.map((g) => (
                <div key={g.i}>
                  {g.done ? <span style={{ color: 'var(--add)' }}>{CHECK}</span> : <span className="spin" />}
                  {GEN_STEPS[g.i]}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div>
          <div className="md">
            <div className="ed">
              <div className="edh">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                  <path d="M3.5 2h6l3 3v9h-9z" />
                  <path d="M9.5 2v3h3" />
                </svg>
                <span className="mono">{repo}/AGENTS.md</span>
                <span className="sp" />
                <span>{dirty ? 'Edited, not saved' : st === 'draft' ? 'Pull request open' : 'Matches main'}</span>
              </div>
              <div className="edw">
                <textarea
                  spellCheck={false}
                  aria-label="AGENTS.md"
                  value={text}
                  autoFocus={false}
                  onChange={(e) => {
                    setText(e.target.value)
                    setNote(MD_NOTE)
                  }}
                />
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="pvh">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                  <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
                  <circle cx="8" cy="8" r="1.8" />
                </svg>
                What each agent reads
                <span className="sp" />
                <span>
                  {P.rules} rules{P.warns ? ` · ${P.warns} to sharpen` : ''}
                </span>
              </div>
              <div
                className="mdpv"
                onMouseOver={(e) => {
                  const r = (e.target as Element).closest<HTMLElement>('.rule')
                  onRuleHover(r ? r.dataset.r!.split(' ') : null)
                }}
                onMouseLeave={() => onRuleHover(null)}
              >
                {P.blocks.map((b, i) => {
                  if (b.t === 'h1')
                    return (
                      <h1 key={i}>
                        <Inline text={b.text} />
                      </h1>
                    )
                  if (b.t === 'p')
                    return (
                      <p key={i}>
                        <Inline text={b.text} />
                      </p>
                    )
                  if (b.t === 'h2')
                    return (
                      <h2 key={i}>
                        <Inline text={b.text} />
                        <Ags keys={b.readers} of={of} />
                      </h2>
                    )
                  if (b.t === 'policy')
                    return (
                      <div key={i} style={{ display: 'contents' }}>
                        <h2>
                          Workspace policy
                          <span className="muted" style={{ fontWeight: 400, fontSize: 12.5 }}>
                            applies everywhere ·{' '}
                            <Link className="lnk" to={to('/admin/policies')}>
                              Policies
                            </Link>
                          </span>
                        </h2>
                        <ul>
                          {POLICY.map((p) => (
                            <li
                              key={p}
                              className={cx('rule locked', ruleState(b.readers))}
                              data-r={b.readers.join(' ')}
                            >
                              {LOCK}
                              <span>{p}</span>
                              {who(b.readers)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )
                  return (
                    <ul key={i}>
                      {b.rules.map((r, j) => (
                        <li key={j} className={cx('rule', ruleState(r.readers))} data-r={r.readers.join(' ')}>
                          <span>
                            <Inline text={r.text} />
                            {r.warn && <span className="warn">{r.warn}</span>}
                          </span>
                          {who(r.readers)}
                        </li>
                      ))}
                    </ul>
                  )
                })}
              </div>
              <div className="readers">
                <span>Reads</span>
                {agents
                  .filter((a) => P.counts[a.k])
                  .map((a) => (
                    <span
                      key={a.k}
                      className={cx('rd', readerState(a.k))}
                      onMouseEnter={() => onReaderHover(a.k)}
                      onMouseLeave={() => onReaderHover(null)}
                    >
                      <Ag a={a} />
                      {a.n}
                      <b>{P.counts[a.k]}</b>
                    </span>
                  ))}
              </div>
            </div>
          </div>
          <div className="mdfoot">
            <small>{note}</small>
            <button
              type="button"
              className="btn"
              disabled={!dirty}
              onClick={() => {
                setText(saved)
                setShown(saved)
              }}
            >
              Discard
            </button>
            <button type="button" className="btn pri" disabled={!dirty || saving} onClick={() => void save()}>
              {saving ? (
                <>
                  <span className="spin" />
                  Opening
                </>
              ) : (
                'Open a pull request'
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
