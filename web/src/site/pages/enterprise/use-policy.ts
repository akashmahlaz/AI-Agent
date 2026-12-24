import { useEffect, useRef, useState } from 'react'
import { changeLine, type Policy, type PolicyKey, START_POLICY, START_TAIL } from './enterprise.data'

export type TailLine = { key: number; text: string }

const now = () => new Date().toISOString().slice(11, 19)

/**
 * The example admin console's state: the policy, which setting changed last
 * (so the YAML can flash it), and the live tail of audit events.
 */
export function usePolicy() {
  const [st, setSt] = useState<Policy>(START_POLICY)
  const [changed, setChanged] = useState<PolicyKey | null>(null)
  const [version, setVersion] = useState(0)
  const [tail, setTail] = useState<TailLine[]>(() => START_TAIL.map((text, key) => ({ key, text })))
  const nextKey = useRef(START_TAIL.length)
  const parTimer = useRef(0)
  useEffect(() => () => clearTimeout(parTimer.current), [])

  const log = (text: string) => setTail((cur) => [...cur, { key: nextKey.current++, text }].slice(-5))

  function set<K extends PolicyKey>(k: K, v: Policy[K]) {
    const next = { ...st, [k]: v }
    setSt(next)
    setChanged(k)
    setVersion((n) => n + 1)
    const line = `${now()}  policy.updated  ${changeLine(next, k)}`
    if (k === 'parallel') {
      clearTimeout(parTimer.current)
      parTimer.current = window.setTimeout(() => log(line), 400)
    } else log(line)
  }

  return { st, changed, version, tail, set }
}

export type PolicyState = ReturnType<typeof usePolicy>
