// Agent marks as the Agents design draws them: a letter in the agent's colour.

export interface Mark {
  k: string
  n: string
  c: string
}

export function Ag({ a, className }: { a: Mark; className?: string }) {
  return (
    <span className={'ag ' + a.c + (className ? ' ' + className : '')} title={a.n}>
      {a.k}
    </span>
  )
}

/** The overlapped marks (.ags) for a list of agent letters. */
export function Ags({ keys, of }: { keys: string[]; of: (k: string) => Mark | undefined }) {
  return (
    <span className="ags">
      {keys.map((k) => {
        const a = of(k)
        return a ? <Ag key={k} a={a} /> : null
      })}
    </span>
  )
}

/** Text with `code` spans, as the preview shows AGENTS.md. */
export function Inline({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/)
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p))}
    </>
  )
}
