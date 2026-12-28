// Who wrote a note or did a step: you, lovecode, or one of the workspace's
// own agents, by its letter.
import { Logo } from '@/components/logo'
import { NAME } from '@/lib/brand'
import type { Who } from './model'
import s from './review.module.css'

export const whoName = (who: Who, name?: string) => (who === 'A' ? 'You' : (name ?? NAME))

export function WhoMark({ who, name }: { who: Who; name?: string }) {
  if (who === 'G') return <Logo size={22} />
  return <span className={`${s.tag} ${who === 'A' ? s.pu : s.p2}`}>{who === 'A' ? 'A' : (name ?? '?')[0]!.toUpperCase()}</span>
}
