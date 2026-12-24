// State the settings sections share: the plan, the members, the connected
// providers and the toast. Kept for the page's lifetime; nothing is sent.
import { createContext, useContext, useState, type ReactNode } from 'react'
import { getUser } from '@/lib/api'
import { useToast } from '@/app/review/toast'
import { API_KEYS, MEMBERS, PLANS, PERIODS, SECTION_NAMES, sum, type ApiKey, type Member, type PlanName, type SectionId } from './settings.data'
import { useDialog } from './dialog'
import s from './settings.module.css'

function useStoreValue(toast: (t: string) => void, dialog: ReturnType<typeof useDialog>) {
  const user = getUser()
  const me = user?.display_name ?? user?.name ?? user?.email?.split('@')[0] ?? 'You'
  const email = user?.email ?? ''
  const [members, setMembers] = useState<Member[]>(() => [{ ...MEMBERS[0]!, n: me, m: email || MEMBERS[0]!.m }, ...MEMBERS.slice(1)])
  const [plan, setPlan] = useState<PlanName>('Team')
  const [paused, setPaused] = useState(false)
  const [keys, setKeys] = useState<(ApiKey & { confirm?: boolean; gone?: boolean })[]>(API_KEYS)
  const billed = members.filter((u) => !u.pending).length
  const P = PLANS[plan]
  const includedHours = P.perMember ? P.hrs * billed : P.hrs
  const monthlyCost = P.perMember ? P.m * billed : P.m
  const used = sum(PERIODS.dec.data)
  return {
    user,
    me,
    email,
    /** The workspace is named after the signed-in user. */
    workspace: (email.split('@')[0] || me).toLowerCase(),
    members,
    setMembers,
    plan,
    setPlan,
    billed,
    includedHours,
    monthlyCost,
    used,
    paused,
    setPaused,
    keys,
    setKeys,
    toast,
    dialog: dialog.open,
    updateDialog: dialog.update,
  }
}

export type Store = ReturnType<typeof useStoreValue>
const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [toastNode, toast] = useToast(s.toast!, s.on!, 2400)
  const dialog = useDialog()
  const value = useStoreValue(toast, dialog)
  return (
    <Ctx.Provider value={value}>
      {children}
      {dialog.node}
      {toastNode}
    </Ctx.Provider>
  )
}

export function useStore() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useStore outside StoreProvider')
  return v
}

export const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)
export const n0 = (n: number) => n.toLocaleString('en-US')
export const money = (n: number) => '$' + (Number.isInteger(n) ? n0(n) : n.toFixed(2))
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
export const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 })
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** Whether the section reading it is the one on screen. */
export const ActiveContext = createContext(false)
export const useActive = () => useContext(ActiveContext)

/** One settings section: its heading and blurb, shown only while active. */
export function Sec({ id, title, desc, children }: { id: SectionId; title?: string; desc: ReactNode; children: ReactNode }) {
  const on = useActive()
  return (
    <section className={cx(s.sec, on && s.on)} id={id} aria-labelledby={`h-${id}`}>
      <div className={s.shead}>
        <h1 id={`h-${id}`}>{title ?? SECTION_NAMES[id]}</h1>
        <p>{desc}</p>
      </div>
      {children}
    </section>
  )
}
export const wait = (ms: number) =>
  new Promise((r) => setTimeout(r, typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms))
