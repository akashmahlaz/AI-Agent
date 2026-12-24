// The handoff and the checks: what each agent did, what needs your eyes,
// and the test mosaic.
import { useState } from 'react'
import { NAME } from '@/lib/brand'
import { Check, Cross } from './icons'
import { AGENTS } from './review.data'
import s from './review.module.css'
import type { ReviewModel } from './source'
import { inline } from './text'
import type { ReviewState } from './use-review'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export function Summary({ model, st, onJump }: { model: ReviewModel; st: ReviewState; onJump: (lineId: string) => void }) {
  return (
    <section id="summary" className={s.hero} aria-labelledby="h-sum">
      <span className={s.state}>
        <span className={s.dotg} />
        Ready for review{model.worked && ` · worked ${model.worked}`}
      </span>
      <h1 id="h-sum">{model.title}</h1>
      <p className={s.lead}>{model.lead}</p>
      <div className={s.stats}>
        <span className={s.stat}>
          <b>{st.files.length}</b> file{st.files.length === 1 ? '' : 's'}
        </span>
        <span className={s.stat}>
          <span className={s.a}>+{st.add}</span>
          <span className={s.d}>−{st.del}</span>
        </span>
        {st.tests !== null && (
          <span className={s.stat}>
            <b>{st.tests}</b> tests passed
          </span>
        )}
        {model.breakAttempts !== null && (
          <span className={s.stat}>
            <b>{model.breakAttempts}</b> break attempts
          </span>
        )}
        <span className={s.stat}>
          <b>{st.counts.open}</b> open notes
        </span>
      </div>

      <ol className={s.relay} aria-label="What each agent did">
        {model.relay.map((r, i) => {
          const who = AGENTS[r.who]
          return (
            <li key={i}>
              <span className={cx(s.tag, s[who.cls])}>{r.who === 'G' ? NAME.slice(0, 1).toUpperCase() : r.who}</span>
              <div>
                <div className={s.who}>
                  {r.name ?? who.name} <small>{r.time}</small>
                </div>
                <p>{inline(r.text)}</p>
              </div>
            </li>
          )
        })}
      </ol>

      {model.attention.length > 0 && (
        <div className={s.attn}>
          <h3>Worth your attention</h3>
          {model.attention.map((a) => (
            <button key={a.key} type="button" onClick={() => a.lineId && onJump(a.lineId)}>
              <span className={cx(s.tag, s.p4)}>R</span>
              <span>
                {inline(a.text)}
                <small>{a.where}</small>
              </span>
              <span className={s.go}>{a.key === 'upi' && st.attnFixed ? <span className={s.ok}>Fixed ✓</span> : a.go}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export function Checks({ model, st }: { model: ReviewModel; st: ReviewState }) {
  const [cap, setCap] = useState<{ suite: number; test?: string } | null>(null)
  const suites = st.suites
  const allOk = model.checks.every((c) => c.ok)
  return (
    <section id="checks" aria-labelledby="h-checks">
      <div className={s.kicker}>Checks</div>
      <h2 className={s.sh} id="h-checks">
        {model.checks.length === 0
          ? 'No checks reported yet'
          : allOk
            ? "Every check passed in the task's workspace"
            : "Some checks failed in the task's workspace"}
      </h2>
      <p className={s.sub}>
        {model.sample
          ? 'Run inside the private sandbox, against this branch. The pink squares are the tests the Tester wrote after trying to break the change on purpose.'
          : 'Run inside the private sandbox, against this branch. These are the checks the agent ran while it worked.'}
      </p>
      <div className={s.checkrow}>
        {model.checks.map((c) => (
          <span key={c.label} className={s.ck} style={c.ok ? undefined : { color: 'var(--del)' }}>
            {c.ok ? <Check s={15} w={2} /> : <Cross />}
            {c.label} <small>{c.label === 'Unit tests' && st.tests !== null ? `${st.tests}/${st.tests} · 36.${st.tests === 212 ? 2 : 9}s` : c.detail}</small>
          </span>
        ))}
      </div>
      <div className={s.mosaic}>
        {suites && (
          <div className={s.suites}>
            {suites.map(([name, count, time], si) => (
              <div key={name} className={s.suite}>
                <div className={s.nm}>
                  <span>{name}</span>
                  <small>
                    {count} · {time}
                  </small>
                </div>
                <div className={s.cells}>
                  {Array.from({ length: count }, (_, i) => {
                    const fresh = si === 0 && st.freshCell && i === count - 1
                    const test = fresh ? model.sample && 'rejects a UPI ID that starts with a dot' : model.broke[name]?.find((x) => x[0] === i)?.[1]
                    return (
                      <span
                        key={i}
                        className={cx(s.cell, test && s.broke, fresh && s.fresh)}
                        tabIndex={0}
                        aria-label={`${test || `${name} test ${i + 1}`}, passed`}
                        onMouseOver={() => setCap({ suite: si, test: test || undefined })}
                        onFocus={() => setCap({ suite: si, test: test || undefined })}
                      />
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className={s.caption} aria-live="polite" style={suites ? undefined : { marginTop: 0, paddingTop: 0, borderTop: 0 }}>
          <span>
            {!suites ? (
              'The agent has not reported test results for this task yet. Each test shows here as a square once it does.'
            ) : cap && suites[cap.suite] ? (
              cap.test ? (
                <>
                  <b style={{ fontWeight: 500 }}>{cap.test}</b> · {suites[cap.suite]![0]}. The Tester broke this first, the Coder fixed it, and this test keeps it fixed.
                </>
              ) : (
                <>
                  <b style={{ fontWeight: 500 }}>{suites[cap.suite]![0]}</b> · {suites[cap.suite]![1]} tests passed in {suites[cap.suite]![2]}.
                </>
              )
            ) : (
              'Point at a square to see the test. Each square is one test that passed.'
            )}
          </span>
          <span className={s.legend}>
            <span>
              <i />
              Passed
            </span>
            <span>
              <i className={s.b} />
              Broke it first, then fixed
            </span>
          </span>
        </div>
      </div>
      {model.brokenList.length > 0 && (
        <ul className={s.broken}>
          {model.brokenList.map((b) => (
            <li key={b.title}>
              <Check w={2} />
              <span>
                <b>{b.title}</b> {b.text}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
