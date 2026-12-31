import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Dialog } from '@/app/ui-kit'
import { api, post, say, type Listed, type Model, type Provider } from './api'
import { Actions } from './bits'

type Pick = { x: Listed; name: string; in: string; out: string }

/** The step after a provider's key: which of its models people get. Several at
    once, with the provider's own prices where it names them. */
export function ChooseModels({ p, have, first, onClose, onSaved }: { p: Provider; have: Model[]; first: boolean; onClose: () => void; onSaved: (said: string) => Promise<void> }) {
  const [picks, setPicks] = useState<Pick[]>([])
  const [find, setFind] = useState('')
  const [plan, setPlan] = useState<Model['minPlan']>('free')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const list = useQuery({ queryKey: ['platform-list', p.id], queryFn: () => api<{ models: Listed[] }>(`/platform/providers/${p.id}/list`).then((r) => r.models), retry: false, staleTime: 5 * 60_000 })
  const q = find.trim().toLowerCase()
  const taken = new Set(have.filter((m) => m.providerId === p.id).map((m) => m.model))
  const hits = (list.data ?? []).filter((x) => !taken.has(x.id) && x.id.toLowerCase().includes(q)).slice(0, 100)
  const toggle = (x: Listed) =>
    setPicks((all) =>
      all.some((k) => k.x.id === x.id)
        ? all.filter((k) => k.x.id !== x.id)
        : [...all, { x, name: (x.name ?? x.id).replace(/^.*[:/]\s*/, '').slice(0, 60), in: x.priceIn == null ? '' : String(x.priceIn), out: x.priceOut == null ? '' : String(x.priceOut) }],
    )
  const edit = (id: string, v: Partial<Pick>) => setPicks((all) => all.map((k) => (k.x.id === id ? { ...k, ...v } : k)))

  const save = async () => {
    setBusy(true)
    setErr('')
    let left = picks
    try {
      for (const k of picks) {
        await post('/platform/models', { providerId: p.id, model: k.x.id, name: k.name.trim(), minPlan: plan, priceIn: Number(k.in), priceOut: Number(k.out), priceCached: k.x.priceCached, contextTokens: k.x.context && k.x.context >= 8000 ? k.x.context : null, isDefault: first && k === picks[0] })
        left = left.filter((o) => o !== k)
      }
      await onSaved(picks.length === 1 ? `People can use ${picks[0]!.name} now` : `People can use ${picks.length} models now`)
      onClose()
    } catch (e) {
      // What went in stays in; the rest can be put right and sent again.
      if (left.length < picks.length) await onSaved(`${picks.length - left.length} added`)
      setPicks(left)
      setErr(`${left[0]?.name}: ${say(e)}`)
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={`Choose models from ${p.name}`}
      sub="People see only the models you choose here. The key stays with you."
      actions={<Actions busy={busy} ok={picks.length > 1 ? `Offer ${picks.length} models` : 'Offer this model'} />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        if (picks.length) void save()
        else setErr('Choose at least one model.')
        return false
      }}
    >
      {list.isError ? (
        <div className="errbox" role="alert">
          <span className="sp">{say(list.error)}</span>
          <button type="button" className="btn sm" onClick={() => void list.refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="fld">
            <label htmlFor="ch-find">Models</label>
            <input id="ch-find" className="inp" autoComplete="off" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
          <div className="models" role="group" aria-label={`Models of ${p.name}`}>
            {list.isLoading && <div className="none">Reading the provider’s models…</div>}
            {list.data && !hits.length && <div className="none">{q ? 'No model has that in its name.' : 'There is nothing left to add from this provider.'}</div>}
            {hits.map((x) => (
              <label key={x.id}>
                <input type="checkbox" checked={picks.some((k) => k.x.id === x.id)} onChange={() => toggle(x)} />
                <span className="mono">{x.id}</span>
                {x.priceIn != null && (
                  <small>
                    ${x.priceIn} / ${x.priceOut}
                  </small>
                )}
              </label>
            ))}
          </div>
        </>
      )}
      {picks.length > 0 && (
        <>
          <div className="picked">
            <div className="ph" aria-hidden="true">
              <span>Name people see</span>
              <span>In, $ per million</span>
              <span>Out, $ per million</span>
            </div>
            {picks.map((k) => (
              <div key={k.x.id}>
                <input className="inp" required maxLength={60} aria-label={`Name for ${k.x.id}`} value={k.name} onChange={(e) => edit(k.x.id, { name: e.target.value })} />
                <input className="inp" type="number" min={0} step="any" required aria-label={`Input price of ${k.x.id}`} value={k.in} onChange={(e) => edit(k.x.id, { in: e.target.value })} />
                <input className="inp" type="number" min={0} step="any" required aria-label={`Output price of ${k.x.id}`} value={k.out} onChange={(e) => edit(k.x.id, { out: e.target.value })} />
              </div>
            ))}
          </div>
          {picks.some((k) => k.x.priceIn == null) && <span className="hint">This provider doesn’t say its prices. Copy them from its site: they count against each plan’s allowance.</span>}
          <div className="fld">
            <label htmlFor="ch-plan">Who gets {picks.length > 1 ? 'them' : 'it'}</label>
            <select id="ch-plan" className="sel" value={plan} onChange={(e) => setPlan(e.target.value as Model['minPlan'])}>
              <option value="free">Everyone, Free too</option>
              <option value="pro">Pro and Team</option>
              <option value="team">Team</option>
            </select>
          </div>
        </>
      )}
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}
