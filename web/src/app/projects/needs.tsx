// The values an app's code asks for and doesn't have yet, each with its
// field, so nobody has to go looking for where to put them.
import './launch.css'
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { projectsApi, type Value } from './data'

/** Where the code reads it: "Used in lib/pay.ts, line 12". */
export const where = (v: Value) => (v.file ? `Used in ${v.file}${v.line ? `, line ${v.line}` : ''}` : 'You set a test value')

export function Need({ project, v, canShare, onChanged, typed, onType, auto }: {
  project: string
  v: Value
  canShare: boolean
  onChanged: () => void
  /** Given: the value is saved by whoever holds it, along with the others. */
  typed?: string
  onType?: (text: string) => void
  auto?: boolean
}) {
  const [own, setOwn] = useState('')
  const text = typed ?? own
  const save = useMutation({ mutationFn: () => projectsApi.setSecret(project, v.name, { live: text }), onSuccess: onChanged })
  const share = useMutation({ mutationFn: () => projectsApi.share(project, v.name, true), onSuccess: onChanged })
  const skip = useMutation({ mutationFn: () => projectsApi.skip(project, v.name, true), onSuccess: onChanged })
  const busy = save.isPending || share.isPending || skip.isPending
  const error = save.error ?? share.error ?? skip.error
  return (
    <form
      className="lneed"
      onSubmit={(e) => {
        e.preventDefault()
        if (!onType && text && !busy) save.mutate()
      }}
    >
      <div className="t">
        <code title={v.name}>{v.name}</code>
        <small title={where(v)}>{where(v)}</small>
      </div>
      <div className="f">
        <input className="inp mono" type="password" autoComplete="new-password" value={text} placeholder="Paste the live value" aria-label={`Live value of ${v.name}`} autoFocus={auto} onChange={(e) => (onType ?? setOwn)(e.target.value)} />
        {!onType && (
          <button className="btn pri" disabled={busy || !text}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        )}
        {v.shared && canShare && (
          <button type="button" className="txt" disabled={busy} onClick={() => share.mutate()}>
            Use the workspace’s value
          </button>
        )}
        <button type="button" className="txt" disabled={busy} onClick={() => skip.mutate()}>
          Not needed
        </button>
      </div>
      {error && (
        <span className="err" role="alert">
          {error.message}
        </span>
      )}
    </form>
  )
}
