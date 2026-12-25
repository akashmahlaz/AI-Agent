// The shared task itself: the head (title, meta, stats), the replay, what
// the agents say, the changes, the tests and the pull request, and the
// footnote on who can open the page.
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { NAME } from '@/lib/brand'
import { route } from '@/app/org/routes'
import { WarnIc } from '@/app/board/team-base'
import { ACTOR, FILES, LINK, TEST_LOG, type ChangedFile } from './share.data'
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
          <span className="tag ok">
            <i />
            Pull request #251 open
          </span>
          <span className="mono">{LINK.repo}</span>
          <span className="mono">lc/upi-checkout → main</span>
          <span>Payments group</span>
          <span>Worked 13m 52s</span>
          <span className="team" style={{ paddingLeft: 7 }}>
            {(['P', 'C', 'T', 'R'] as const).map((a) => (
              <span key={a} className={'ag ' + ACTOR[a].cls}>{a}</span>
            ))}
          </span>
        </div>
        <div className="stats">
          <span className="stat"><b>9</b> files</span>
          <span className="stat"><b className="a">+412</b> <b className="d">−88</b></span>
          <span className="stat"><Ok /><b>212</b> tests passed</span>
          <span className="stat"><b>6</b> break attempts</span>
          <span className="stat"><b>1</b> note for a person</span>
        </div>
      </div>

      <section aria-label="Replay">
        <h2 className="sh">
          How the team got there <small>Replay the 14 minutes, step by step</small>
        </h2>
        <Replay autoplay={autoplay} run={run} />
      </section>

      <section aria-label="Summary">
        <h2 className="sh">What the agents say</h2>
        <div className="sum">
          <div className="sbox">
            <h3>What changed</h3>
            <ul>
              <li>UPI is a payment method, with UPI ID checks</li>
              <li>India sees UPI first, everyone else cards first</li>
              <li>The order API reads methods from one provider table</li>
            </ul>
          </div>
          <div className="sbox">
            <h3>How it was tested</h3>
            <ul>
              <li>212 tests pass, 14 of them new</li>
              <li>Six attempts to break it. The one that worked is fixed and pinned by a test</li>
            </ul>
          </div>
          <div className="sbox watch">
            <h3>
              <WarnIc s={14} />
              Worth a person’s eye
            </h3>
            <ul>
              <li>Should business accounts in India also see UPI first? The agents left this for Meera.</li>
            </ul>
          </div>
        </div>
      </section>

      <section aria-label="Changes">
        <h2 className="sh">
          Changes <small>9 files · read only</small>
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
              <small>#251 · opened by Akashdeep · Dec 24, 12:16</small>
            </div>
          </div>
          <dl>
            <dt>Status</dt>
            <dd>
              <span className="tag ok">
                <i />
                Open
              </span>
              Not merged yet
            </dd>
            <dt>Checks</dt>
            <dd>
              <Ok /> 3 of 3 passing
            </dd>
            <dt>Review</dt>
            <dd>
              <span className="av xs g2">M</span>Meera Iyer asked to review
            </dd>
            <dt>Into</dt>
            <dd className="mono" style={{ fontSize: 12 }}>
              {LINK.repo} · main
            </dd>
          </dl>
          <Link className="btn sm" to={route('/review/sample')} style={{ alignSelf: 'flex-start', marginTop: 'auto' }}>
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
    if (!f.lines) return void navigate({ to: route('/review/sample') })
    setOpen((o) => ({ ...o, [i]: !o[i] }))
  }
  return (
    <div className="fl">
      {FILES.map((f, i) => (
        <FileRow key={f.name} f={f} open={!!open[i]} onClick={() => onRow(f, i)} />
      ))}
      <div className="dmore">
        <span>Comments and suggestions are for people working on the task.</span>
        <Link to={route('/review/sample')}>Open the full review in {NAME}</Link>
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
        <b>212</b>
        <span>passed · 0 failed · 36.2s</span>
      </div>
      <div className="tbar">
        <i style={{ flexGrow: 198, background: 'var(--add)' }} />
        <i style={{ flexGrow: 14, background: 'var(--s1)' }} />
      </div>
      <div className="tl">
        <div>
          <Ok />
          <span>
            198 existing tests<small>Nothing that worked before broke</small>
          </span>
        </div>
        <div>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--s1)" strokeWidth="2" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
          <span>
            14 new tests<small>Country order, UPI ID checks, the empty-country fallback</small>
          </span>
        </div>
        <div>
          <svg className="x" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3" />
          </svg>
          <span>
            1 break attempt worked, then fixed<small>India with no shipping country</small>
          </span>
        </div>
      </div>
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

