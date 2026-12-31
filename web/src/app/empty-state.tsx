// The New task page: a headline over the glow, the composer and a few ideas.
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ErrorLine } from './cards'

const IDEAS = ['Fix the flaky login test', 'Add Hindi to the menu', 'Write tests for checkout', 'Find slow database queries']

export function EmptyState(props: {
  composer: ReactNode
  /** No model provider is connected yet. */
  noModels: boolean
  /** lovecode has models, but with a bigger plan than this one. */
  needsPlan?: boolean
  error: string | null
  onIdea: (text: string) => void
}) {
  return (
    <section className="empty" aria-label="New task">
      <h1>What are we building today?</h1>
      <p className="lead">
        {props.noModels && props.needsPlan ? (
          <>
            lovecode’s models come with a bigger plan. <Link to="/settings" search={{ section: 'billing' }}>See plans</Link>, or <Link to="/settings" search={{ section: 'providers' }}>use your own key</Link>.
          </>
        ) : props.noModels ? (
          <>
            <Link to="/settings" search={{ section: 'providers' }}>Connect a model provider</Link> to start.
          </>
        ) : (
          'Describe the work. lovecode writes it, tests it, and brings it back for your review.'
        )}
      </p>
      {props.composer}
      <div className="ideas">
        {IDEAS.map((t) => (
          <button key={t} type="button" onClick={() => props.onIdea(t)}>
            {t}
          </button>
        ))}
      </div>
      {props.error && <ErrorLine text={props.error} />}
    </section>
  )
}
