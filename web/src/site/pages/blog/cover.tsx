import type { Motif } from './blog.data'

/** The product detail on a post's cover: four agent badges, or a few lines of mono text. */
export function MotifView({ motif }: { motif: Motif }) {
  if (motif === 'agents')
    return (
      <div className="motif agents">
        <span className="agent a-plan">P</span>
        <span className="agent a-code">C</span>
        <span className="agent a-test">T</span>
        <span className="agent a-review">R</span>
      </div>
    )
  return (
    <div className="motif">
      {motif.map((line, i) => (
        <span key={i}>
          {i > 0 && <br />}
          {line.map((part, j) =>
            typeof part === 'string' ? (
              part
            ) : (
              <span key={j} className={part.tone}>
                {part.text}
              </span>
            ),
          )}
        </span>
      ))}
    </div>
  )
}
