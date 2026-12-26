// The shared task itself: the head (title, meta, stats), the replay, what
// the agents say, the changes, the tests and the pull request, and the
// footnote on who can open the page.
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { NAME } from '@/lib/brand'
import { route } from '@/app/org/routes'
import { WarnIc } from '@/app/board/team-base'
import { ACTOR, FILES, LINK, TEST_LOG, VIEW, type ChangedFile } from './share.data'
import { Replay } from './replay'
import { Term } from './runs'

const Ok = () => (
  <svg className="ok" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
const Chev = () => (
  <svg className="chev" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M6 3.5L10.5 8 6 12.5" />
  </svg>
)

export function ShareBody({ owner, showDiff, autoplay, run }: { owner: boolean; showDiff: boolean; autoplay: boolean; run: number }) {
  return (
    <>
      <div className="hd">
        <span className="ro">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
            <circle cx="8" cy="8" r="2" />
          </svg>
          Read only · for people in {LINK.workspace}
        </span>
        <h1>{LINK.title}</h1>
        <div className="meta">
          {VIEW.pr.n != null && (
            <span className={'tag ' + (VIEW.pr.state === 'closed' ? 'warn' : VIEW.pr.state === 'merged' ? 'pur' : 'ok')}>
              <i />
              Pull request #{VIEW.pr.n} {VIEW.pr.state === 'merged' ? 'merged' : VIEW.pr.state === 'closed' ? 'closed' : 'open'}
            </span>
          )}
          {LINK.repo && <span className="mono">{LINK.repo}</span>}
          {VIEW.branch && (
            <span className="mono">
              {VIEW.branch} → {VIEW.base}
            </span>
          )}
          {VIEW.group && <span>{VIEW.group}</span>}
          {VIEW.worked && <span>Worked {VIEW.worked}</span>}
          <span className="team" style={{ paddingLeft: 7 }}>
            {VIEW.team.map((a) => (
              <span key={a} className={'ag ' + ACTOR[a].cls}>
                {a}
              </span>
            ))}
          </span>
        </div>
        <div className="stats">
          <span className="stat">
            <b>{VIEW.stats.files}</b> {VIEW.stats.files === 1 ? 'file' : 'files'}
          </span>
          <span className="stat">
            <b className="a">+{VIEW.stats.add}</b> <b className="d">−{VIEW.stats.del}</b>
          </span>
          {VIEW.stats.tests != null && (
            <span className="stat">
              <Ok />
              <b>{VIEW.stats.tests}</b> tests passed
            </span>
          )}
          {VIEW.stats.breaks != null && (
            <span className="stat">
              <b>{VIEW.stats.breaks}</b> break attempts
            </span>
          )}
          <span className="stat">
            <b>{VIEW.stats.notes}</b> {VIEW.stats.notes === 1 ? 'note' : 'notes'} for a person
          </span>
        </div>
      </div>

      <section aria-label="Replay">
        <h2 className="sh">
          How the team got there{' '}
          <small>
            Replay the {VIEW.minutes} {VIEW.minutes === 1 ? 'minute' : 'minutes'}, step by step
          </small>
        </h2>
        <Replay autoplay={autoplay} run={run} />
      </section>

      <section aria-label="Summary">
        <h2 className="sh">What the agents say</h2>
        <div className="sum">
          <div className="sbox">
            <h3>What changed</h3>
            <ul>
              {VIEW.changed.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </div>
          <div className="sbox">
            <h3>How it was tested</h3>
            <ul>
              {VIEW.tested.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </div>
          <div className="sbox watch">
            <h3>
              <WarnIc s={14} />
              Worth a person’s eye
            </h3>
            <ul>
              {VIEW.watch.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section aria-label="Changes">
        <h2 className="sh">
          Changes{' '}
          <small>
            {VIEW.stats.files} {VIEW.stats.files === 1 ? 'file' : 'files'} · read only
          </small>
        </h2>
        {showDiff ? (
          <Files />
        ) : (
          <div className="hiddenDiff">
            {LINK.by} shared this without the code. Open the task in {NAME} to see the diff, if you have access to {LINK.repo}.
          </div>
        )}
      </section>

      <div className="two">
        <Tests showLog={showDiff} />
        <section className="tbox prc" aria-label="Pull request">
          <div className="prh">
            <span className="ic">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <circle cx="4" cy="3.5" r="1.6" />
                <circle cx="4" cy="12.5" r="1.6" />
                <circle cx="12" cy="12.5" r="1.6" />
                <path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" />
                <path d="M8.5 3L7 4.5 8.5 6" />
              </svg>
            </span>
            <div>
              <b>{LINK.title}</b>
              <small>{VIEW.pr.line}</small>
            </div>
          </div>
          <dl>
            <dt>Status</dt>
            <dd>
              {VIEW.pr.n == null ? (
                <>Not opened yet</>
              ) : (
                <>
                  <span className={'tag ' + (VIEW.pr.state === 'closed' ? 'warn' : VIEW.pr.state === 'merged' ? 'pur' : 'ok')}>
                    <i />
                    {VIEW.pr.state === 'merged' ? 'Merged' : VIEW.pr.state === 'closed' ? 'Closed' : 'Open'}
                  </span>
                  {VIEW.pr.state === 'merged' ? '' : 'Not merged yet'}
                </>
              )}
            </dd>
            <dt>Checks</dt>
            <dd>
              <Ok /> {VIEW.pr.checks}
            </dd>
            <dt>Review</dt>
            <dd>
              {VIEW.pr.reviewer ? (
                <>
                  {VIEW.sample && <span className="av xs g2">M</span>}
                  {VIEW.pr.reviewer}
                </>
              ) : (
                'No review yet'
              )}
            </dd>
            <dt>Into</dt>
            <dd className="mono" style={{ fontSize: 12 }}>
              {LINK.repo} · {VIEW.base}
            </dd>
          </dl>
          <Link className="btn sm" to={route(VIEW.review)} style={{ alignSelf: 'flex-start', marginTop: 'auto' }}>
            Open the review
          </Link>
        </section>
      </div>

      <p className="foot">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <rect x="3" y="7" width="10" height="7" rx="2" />
          <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
        </svg>
        <span>
          Only people in {LINK.workspace} who are signed in can open this page. It doesn’t show secrets or the sandbox, and nothing here can change the task.{' '}
          {owner ? 'You' : LINK.by} can turn the link off at any time. Every view is in the workspace audit log.
        </span>
      </p>
    </>
  )
}

/** The changed files: the first opens with its diff and the reviewers' notes; files with no diff here open the full review. */
function Files() {
  const [open, setOpen] = useState<Record<number, boolean>>({ 0: true })
  const navigate = useNavigate()
  const onRow = (f: ChangedFile, i: number) => {
    if (!f.lines) return void navigate({ to: route(VIEW.review) })
    setOpen((o) => ({ ...o, [i]: !o[i] }))
  }
  return (
    <div className="fl">
      {FILES.map((f, i) => (
        <FileRow key={f.name} f={f} open={!!open[i]} onClick={() => onRow(f, i)} />
      ))}
      <div className="dmore">
        <span>Comments and suggestions are for people working on the task.</span>
        <Link to={route(VIEW.review)}>Open the full review in {NAME}</Link>
      </div>
    </div>
  )
}

function FileRow({ f, open, onClick }: { f: ChangedFile; open: boolean; onClick: () => void }) {
  return (
    <>
      <button type="button" className="frow" aria-expanded={open} onClick={onClick}>
        {f.lines ? <Chev /> : <span style={{ width: 12 }} />}
        <span className="fn">{f.name}</span>
        <span className="a">+{f.add}</span>
        {f.del > 0 && <span className="d">−{f.del}</span>}
      </button>
      {f.lines && (
        <div className={'diff' + (open ? '' : ' hidden')}>
          {f.lines.map((l, j) =>
            'note' in l ? (
              <div key={j} className="rnote">
                <span className={'ag ' + ACTOR[l.note].cls}>{l.note}</span>
                <div>
                  <b style={{ fontWeight: 500 }}>{ACTOR[l.note].name}</b> · {l.text}
                </div>
              </div>
            ) : (
              <div key={j} className={'ln' + (l.k === '+' ? ' add' : l.k === '-' ? ' del' : '')}>
                <i>{l.n}</i>
                <b>{l.k === '-' ? '−' : l.k}</b>
                {l.text}
              </div>
            ),
          )}
        </div>
      )}
    </>
  )
}

function Tests({ showLog }: { showLog: boolean }) {
  const [log, setLog] = useState(false)
  return (
    <section className="tbox" aria-label="Test results">
      <h2 className="sh" style={{ fontSize: 15 }}>
        Tests
      </h2>
      <div className="tbig">
        <b>{VIEW.tests.passed}</b>
        <span>
          passed · {VIEW.tests.failed} failed
          {VIEW.tests.dur ? ` · ${VIEW.tests.dur}` : ''}
        </span>
      </div>
      {VIEW.tests.runs ? (
        <>
          <div className="tbar">
            <i
              style={{
                flexGrow: Math.max(1, VIEW.tests.passed),
                background: 'var(--add)',
              }}
            />
            {VIEW.tests.failed > 0 && (
              <i
                style={{
                  flexGrow: VIEW.tests.failed,
                  background: 'var(--del)',
                }}
              />
            )}
          </div>
          <div className="tl">
            {VIEW.tests.runs.map((t, i) => (
              <div key={i}>
                {t.ok ? (
                  <Ok />
                ) : (
                  <svg className="x" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                    <path d="M8 2l6.5 11.5h-13z" />
                    <path d="M8 6.5v3" />
                  </svg>
                )}
                <span>
                  {t.title}
                  <small>{t.detail}</small>
                </span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="tbar">
            <i style={{ flexGrow: 198, background: 'var(--add)' }} />
            <i style={{ flexGrow: 14, background: 'var(--s1)' }} />
          </div>
          <div className="tl">
            <div>
              <Ok />
              <span>
                198 existing tests
                <small>Nothing that worked before broke</small>
              </span>
            </div>
            <div>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--s1)" strokeWidth="2" aria-hidden="true">
                <path d="M8 3v10M3 8h10" />
              </svg>
              <span>
                14 new tests
                <small>Country order, UPI ID checks, the empty-country fallback</small>
              </span>
            </div>
            <div>
              <svg className="x" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M8 2l6.5 11.5h-13z" />
                <path d="M8 6.5v3" />
              </svg>
              <span>
                1 break attempt worked, then fixed
                <small>India with no shipping country</small>
              </span>
            </div>
          </div>
        </>
      )}
      {showLog && (
        <>
          <button type="button" className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setLog((v) => !v)}>
            {log ? 'Hide test log' : 'Show test log'}
          </button>
          <Term lines={TEST_LOG} className={log ? undefined : 'hidden'} />
        </>
      )}
    </section>
  )
}
