// Instructions and Memory: the agent's standing instructions, the facts it
// remembers and the skills it learned. Real, as on the settings page before
// this design, drawn in the design's cards.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { api } from '@/lib/api'
import { memoryQuery, personaQuery, skillsQuery, type Memory } from '@/lib/queries'
import s from '../settings.module.css'
import { cx, Sec, useStore } from '../store'

const MAX = 8000

export function Instructions() {
  const { data } = useQuery(personaQuery)
  return (
    <Sec id="instructions" desc="The agent follows these in every task: your stack, code style, how to test, what to avoid.">
      {data ? <InstructionsForm key={data.instructions} initial={data.instructions} /> : <div className={cx(s.card, s.empty)}>Loading…</div>}
    </Sec>
  )
}

function InstructionsForm({ initial }: { initial: string }) {
  const store = useStore()
  const client = useQueryClient()
  const [text, setText] = useState(initial)
  const save = useMutation({
    mutationFn: (instructions: string) => api<{ instructions: string }>('/persona', { method: 'PUT', body: JSON.stringify({ instructions }) }),
    onSuccess: (saved) => {
      client.setQueryData(personaQuery.queryKey, saved)
      store.toast('Instructions saved')
    },
  })
  const over = text.length > MAX
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!over) save.mutate(text.trim())
  }
  return (
    <form className={s.card} onSubmit={submit}>
      <div style={{ padding: 18 }}>
        <textarea
          className={cx(s.inp, over && s.bad)}
          style={{ height: 'auto', minHeight: 180, padding: '10px 12px', resize: 'vertical', lineHeight: 1.55 }}
          aria-label="Instructions"
          placeholder="Use TypeScript strict mode. Run npm test before opening a pull request."
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <div className={s.cfoot}>
        <small style={save.error || over ? { color: 'var(--del)' } : undefined}>
          {save.error ? save.error.message : over ? `Keep it under ${MAX} characters` : `${text.length} / ${MAX}`}
        </small>
        <button className={cx(s.btn, s.pri)} type="submit" disabled={save.isPending || text === initial || over}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  )
}

export function MemorySection() {
  const { data = [] } = useQuery(memoryQuery)
  const { data: skills = [] } = useQuery(skillsQuery)
  // Forgetting shows at once and comes back if the server refuses.
  const forget = useMutation({
    mutationFn: (id: string) => api(`/memory/${id}`, { method: 'DELETE' }),
    onMutate: async (id, context) => {
      await context.client.cancelQueries({ queryKey: memoryQuery.queryKey })
      const previous = context.client.getQueryData<Memory[]>(memoryQuery.queryKey)
      context.client.setQueryData<Memory[]>(memoryQuery.queryKey, (old) => old?.filter((m) => m.id !== id))
      return { previous }
    },
    onError: (_e, _id, result, context) => context.client.setQueryData(memoryQuery.queryKey, result?.previous),
    onSettled: (_d, _e, _id, _r, context) => context.client.invalidateQueries({ queryKey: memoryQuery.queryKey }),
  })
  return (
    <Sec id="memory" desc="Facts the agent saved to remember across tasks. Remove anything that's wrong or out of date.">
      <div className={s.card}>
        {data.length === 0 && <div className={s.empty}>Nothing saved yet.</div>}
        {data.map((m) => (
          <div key={m.id} className={s.row}>
            <div className={s.rl}>
              <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.content}</span>
            </div>
            <div className={s.rc}>
              <button type="button" className={cx(s.btn, s.sm)} onClick={() => forget.mutate(m.id)}>
                Forget
              </button>
            </div>
          </div>
        ))}
      </div>
      {skills.length > 0 && (
        <div className={s.blk}>
          <h2>Skills</h2>
          <div className={s.card}>
            {skills.map((k) => (
              <div key={k.id} className={s.row}>
                <div className={s.rl}>
                  <b>{k.name}</b>
                  {k.description && <small>{k.description}</small>}
                </div>
                <div className={s.rc} style={{ color: 'var(--faint)', fontSize: 12.5 }}>
                  used {k.invocationCount}×{k.invocationCount > 0 && `, ${Math.round((k.successCount / k.invocationCount) * 100)}% worked`}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Sec>
  )
}
