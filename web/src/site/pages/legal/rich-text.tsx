import { Link } from '@tanstack/react-router'
import { Fragment } from 'react'
import { NAME } from '@/lib/brand'
import type { Inline } from './legal.types'

/** Renders a run of typed inline content: text, the name, bold, code and links. */
export function Rich({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((n, i) => (
        <Fragment key={i}>{renderInline(n)}</Fragment>
      ))}
    </>
  )
}

function renderInline(n: Inline) {
  if (typeof n === 'string') return n
  if ('name' in n) return NAME
  if ('b' in n)
    return (
      <strong>
        <Rich nodes={n.b} />
      </strong>
    )
  if ('code' in n) return <code>{n.code}</code>
  if ('to' in n) {
    return (
      <Link to={n.to} hash={n.hash}>
        <Rich nodes={n.t} />
      </Link>
    )
  }
  return null
}

/** Plain text of inline content, for word counts and labels. */
export function plain(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      if (typeof n === 'string') return n
      if ('name' in n) return NAME
      if ('b' in n) return plain(n.b)
      if ('code' in n) return n.code
      if ('to' in n) return plain(n.t)
      return ''
    })
    .join('')
}
