// 4. The Coder's model provider is out of credit (or not answering). A
// diagram wires each agent to its provider; moving the Coder and Reviewer
// to the backup re-draws their wires green.
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  AgentTag, Badge, BusyLabel, CauseSeg, Code, Composer, cx, Dock, Icon, Kept, Lnk, Plan, s, Section, StateCard, Status, team, Thread, TopBar,
  Turn, You, useTimers, type Agent, type StateProps,
} from './parts'

type Cause = 'credit' | 'down'
const V = {
  credit: {
    h: "The Coder's model provider is out of credit",
    c: (
      <>
        Your primary provider key, ending in <span className={s.mono}>a91c</span>, answered “insufficient balance” at 11:05. The Planner and Tester
        use your backup provider, so they kept working.
      </>
    ),
    pa: 'no credit · a91c',
    l: 'Add credit or change keys',
  },
  down: {
    h: "The Coder's model provider isn't answering",
    c: 'Your primary provider has returned server errors for 6 minutes. We retried 4 times with growing gaps. The Planner and Tester use your backup provider, so they kept working.',
    pa: 'errors for 6 min · a91c',
    l: 'Check provider status',
  },
}
const NODES: Agent[] = ['p', 'c', 't', 'r']
const NAMES: Record<Agent, string> = { p: 'Planner', c: 'Coder', t: 'Tester', r: 'Reviewer' }

export function ProviderState({ onMenu }: StateProps) {
  const { later } = useTimers()
  const [cause, setCause] = useState<Cause>('credit')
  const [busy, setBusy] = useState(false)
  const [moved, setMoved] = useState(false)
  const d = V[cause]

  const move = () => {
    setBusy(true)
    later(() => setMoved(true), 1100)
  }

  const small: Record<Agent, [string, string?]> = {
    p: ['working', 'ok'],
    c: moved ? ['working', 'ok'] : ['waiting', 'bad'],
    t: ['working', 'ok'],
    r: [moved ? 'up next · backup' : 'up next'],
  }

  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Add refund webhooks"
        repo="billing-api"
        branch="lc/refund-webhooks"
        status={moved ? <Status>Working 10m</Status> : <Status tone="warn">Coder waiting</Status>}
        team={team('busy', moved ? 'busy' : 'off', 'busy', 'off')}
      />
      <Thread>
        <You>Send a signed webhook to the merchant when a refund succeeds or fails. Retry with backoff for 24 hours.</You>
        <Turn a="p">
          <Plan
            items={[
              [
                'ok',
                <>
                  Add <Code>refund.succeeded</Code> and <Code>refund.failed</Code> events
                </>,
              ],
              ['ok', "Sign payloads with the merchant's secret"],
              [
                'wait',
                moved ? (
                  <>
                    Retry queue with exponential backoff <span style={{ color: 'var(--faint)', fontSize: '12.5px' }}>· Coder</span>
                  </>
                ) : (
                  'Retry queue with exponential backoff'
                ),
              ],
            ]}
          />
        </Turn>
        <StateCard
          ok={moved}
          badge={moved ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="warn" icon={<Icon n="key" />} />}
          title={moved ? 'The Coder is working again, on your backup provider' : d.h}
          aside={
            <CauseSeg
              label="Cause"
              value={cause}
              onChange={setCause}
              hidden={moved}
              options={[
                ['credit', 'Out of credit'],
                ['down', 'Not answering'],
              ]}
            />
          }
          cause={moved ? 'Only this task moved. When the primary key has credit again, new tasks go back to it on their own.' : d.c}
          foot={
            moved ? (
              <>
                <small>Want this to happen without asking next time?</small>
                <Link className={s.btn} to="/settings" search={{ section: 'providers' }}>
                  Turn on automatic fallback
                </Link>
              </>
            ) : (
              <>
                <button type="button" className={cx(s.btn, s.pri)} disabled={busy} onClick={move}>
                  <BusyLabel busy={busy} busyText="Moving to the backup">
                    Move Coder and Reviewer to the backup
                  </BusyLabel>
                </button>
                <span className={s.sp} />
                <Lnk to="/settings" search={{ section: 'providers' }}>
                  {d.l}
                </Lnk>
              </>
            )
          }
        >
          <Routes moved={moved} small={small} pa={d.pa} />
          <Kept>The Coder's last step is saved. It retries the moment its provider answers, so nothing is lost while you decide.</Kept>
        </StateCard>
      </Thread>
      <Dock>
        <Composer repo="billing-api" branch="lc/refund-webhooks" />
      </Dock>
    </Section>
  )
}

/** Agents on the left, providers on the right, a curved wire between each pair. */
function Routes({ moved, small, pa }: { moved: boolean; small: Record<Agent, [string, string?]>; pa: string }) {
  const box = useRef<HTMLDivElement>(null)
  const nodes = useRef<Partial<Record<Agent, HTMLDivElement | null>>>({})
  const pA = useRef<HTMLDivElement>(null)
  const pB = useRef<HTMLDivElement>(null)
  const [wires, setWires] = useState<{ k: Agent; d: string; stroke: string; dash: boolean; op: number }[]>([])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const draw = () => {
      if (!el.offsetWidth || !pA.current || !pB.current) return
      const br = el.getBoundingClientRect()
      const pt = (n: HTMLElement, left: boolean): [number, number] => {
        const r = n.getBoundingClientRect()
        return [left ? r.left - br.left : r.right - br.left, r.top - br.top + r.height / 2]
      }
      const A = pA.current, B = pB.current
      const map: Record<Agent, HTMLElement> = { p: B, c: moved ? B : A, t: B, r: moved ? B : A }
      setWires(
        NODES.map((k) => {
          const [x1, y1] = pt(nodes.current[k]!, false)
          const [x2, y2] = pt(map[k], true)
          const mx = (x1 + x2) / 2
          const bad = map[k] === A
          return {
            k,
            d: `M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`,
            stroke: bad ? (k === 'c' ? 'var(--del)' : 'var(--line2)') : 'var(--add)',
            dash: bad,
            op: k === 'r' && !moved ? 0.7 : 1,
          }
        }),
      )
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    return () => ro.disconnect()
  }, [moved, pa])

  return (
    <div className={cx(s.bx, s.routes)} ref={box}>
      <div className={s.col}>
        {NODES.map((k) => (
          <div key={k} className={s.anode} ref={(n) => void (nodes.current[k] = n)}>
            <AgentTag a={k} />
            {NAMES[k]}
            <small className={cx(small[k][1] && s[small[k][1]])}>{small[k][0]}</small>
          </div>
        ))}
      </div>
      <div />
      <div className={s.col}>
        <div className={cx(s.pnode, s.bad)} ref={pA}>
          <span className={s.pi} style={{ background: '#c96442' }}>
            A
          </span>
          <span>
            <b>Primary provider</b>
            <small>{pa}</small>
          </span>
        </div>
        <div className={s.pnode} ref={pB}>
          <span className={s.pi} style={{ background: '#3a7bf0' }}>
            B
          </span>
          <span>
            <b>Backup provider</b>
            <small>healthy · 02be</small>
          </span>
        </div>
      </div>
      <svg className={s.rwires} aria-hidden="true">
        {wires.map((w) => (
          <path key={w.k} d={w.d} stroke={w.stroke} strokeDasharray={w.dash ? '4 4' : undefined} opacity={w.op} />
        ))}
      </svg>
    </div>
  )
}

