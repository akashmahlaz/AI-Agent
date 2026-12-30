import { Fragment, useEffect, useRef, type Ref } from 'react'
import { GitHubIcon } from '../icons'
import { STEPS } from '../steps'
import { IDEAS, NEW_IDEAS } from './onboarding.data'
import { Step } from './parts'

interface Props {
  /** Ideas drawn from the repository's own files, once read. */
  ideas?: string[]
  headingRef: Ref<HTMLHeadingElement>
  repo: string
  branch: string
  modeLabel: string
  task: string
  onTask: (v: string) => void
  error: string
  starting: boolean
  onBack: () => void
  onStart: () => void
}

/** Step 4: the first task, said the way you'd tell a colleague. */
export function StepTask(p: Props) {
  const ta = useRef<HTMLTextAreaElement>(null)
  // The box takes focus once the step is in, as in the design.
  useEffect(() => {
    const t = setTimeout(() => ta.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [])
  const ready = p.task.trim().length >= 8
  return (
    <Step n={4} title="Give the team its first task." headingRef={p.headingRef} sub="Describe it the way you'd tell a colleague. Small and real is perfect for a first run.">
      <div className="block">
        <div className="ta">
          <textarea
            ref={ta}
            rows={4}
            placeholder={p.repo ? 'For example: the login test fails about one run in ten. Find out why and fix it.' : 'For example: build a page where customers can book a table and I get an email.'}
            aria-label="First task"
            aria-describedby="taskErr"
            value={p.task}
            onChange={(e) => p.onTask(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ready && !p.starting) p.onStart()
            }}
          />
          <div className="meta">
            <span className="chipx">
              {p.repo && <GitHubIcon size={12} />}
              <b>{p.repo || 'New project'}</b>
            </span>
            {p.repo && <span className="chipx mono br">{p.branch}</span>}
            <span className="chipx">{p.modeLabel}</span>
          </div>
        </div>
        <p className={p.error ? 'err on' : 'err'} id="taskErr" role="alert">
          {p.error}
        </p>
        <div className="lab ideas-lab">{!p.repo ? 'Ideas to start with' : p.ideas ? `Ideas from reading ${p.repo}` : `Ideas to start with in ${p.repo}`}</div>
        <div className="ideas">
          {(p.repo ? (p.ideas ?? IDEAS) : NEW_IDEAS).map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => {
                p.onTask(idea)
                ta.current?.focus()
              }}
            >
              {idea}
            </button>
          ))}
        </div>
        <div className="flow" aria-label="What happens next">
          {STEPS.map((a, i) => (
            <Fragment key={a.name}>
              <span className="ag">
                <i className={a.tone}>{i + 1}</i>
                {a.verb}
              </span>
              <span className="ar">→</span>
            </Fragment>
          ))}
          <span>{p.repo ? 'you open the PR' : 'you see it running'}</span>
        </div>
      </div>

      <div className="foot">
        <button className="btn ghost" type="button" disabled={p.starting} onClick={p.onBack}>
          Back
        </button>
        <button className="btn next" type="button" disabled={!ready || p.starting} onClick={p.onStart}>
          {p.starting ? (
            <>
              <span className="spin on-ink" />
              Starting
            </>
          ) : (
            'Start the task'
          )}
        </button>
      </div>
    </Step>
  )
}
