import { Logo } from '@/components/logo'
import type { Motif } from './blog.data'

/** The product detail on a post's cover: the product mark, or a few lines of mono text. */
export function MotifView({ motif }: { motif: Motif }) {
  if (motif === 'agents')
    return (
      <div className="motif agents">
        <Logo size={34} />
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
