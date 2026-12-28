// 4. The model provider is out of credit (or not answering). A diagram wires
// the task to its provider; moving it to the backup re-draws the wire green.
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Logo } from '@/components/logo'
import { NAME } from '@/lib/brand'
import {
  Badge, BusyLabel, CauseSeg, Code, Composer, cx, Dock, Icon, Kept, Lnk, Plan, s, Section, StateCard, Status, Thread, TopBar,
  Turn, You, useTimers, type StateProps,
} from './parts'

type Cause = 'credit' | 'down'
const V = {
  credit: {
    h: "Your model provider is out of credit",
    c: (
      <>
        Your primary provider key, ending in <span className={s.mono}>a91c</span>, answered “insufficient balance” at 11:05. Your
        backup provider still has credit.
      </>
    ),
    pa: 'no credit · a91c',
    l: 'Add credit or change keys',
  },
  down: {
    h: "Your model provider isn't answering",
    c: 'Your primary provider has returned server errors for 6 minutes. We retried 4 times with growing gaps. Your backup provider is answering.',
    pa: 'errors for 6 min · a91c',
    l: 'Check provider status',
  },
}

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

  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Add refund webhooks"
        repo="billing-api"
        branch="lc/refund-webhooks"
        status={moved ? <Status>Working 10m</Status> : <Status tone="warn">Waiting</Status>}
      />
      <Thread>
        <You>Send a signed webhook to the merchant when a refund succeeds or fails. Retry with backoff for 24 hours.</You>
        <Turn>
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
                    Retry queue with exponential backoff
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
          title={moved ? 'Working again, on your backup provider' : d.h}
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
                    Move this task to the backup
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
          <Routes moved={moved} pa={d.pa} />
          <Kept>The last step is saved. It retries the moment the provider answers, so nothing is lost while you decide.</Kept>
        </StateCard>
      </Thread>
      <Dock>
        <Composer repo="billing-api" branch="lc/refund-webhooks" />
      </Dock>
    </Section>
  )
}

/** The task on the left, providers on the right, a curved wire to the one it uses. */
function Routes({ moved, pa }: { moved: boolean; pa: string }) {
  const box = useRef<HTMLDivElement>(null)
  const node = useRef<HTMLDivElement>(null)
  const pA = useRef<HTMLDivElement>(null)
  const pB = useRef<HTMLDivElement>(null)
  const [wire, setWire] = useState('')

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const draw = () => {
      const to = moved ? pB.current : pA.current
      if (!el.offsetWidth || !node.current || !to) return
      const br = el.getBoundingClientRect()
      const a = node.current.getBoundingClientRect()
      const b = to.getBoundingClientRect()
      const [x1, y1, x2, y2] = [a.right - br.left, a.top - br.top + a.height / 2, b.left - br.left, b.top - br.top + b.height / 2]
      const mx = (x1 + x2) / 2
      setWire(`M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`)
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    return () => ro.disconnect()
  }, [moved, pa])

  return (
    <div className={cx(s.bx, s.routes)} ref={box}>
      <div className={s.col} style={{ justifyContent: 'center' }}>
        <div className={s.anode} ref={node}>
          <Logo size={22} />
          {NAME}
          <small className={moved ? s.ok : s.bad}>{moved ? 'working' : 'waiting'}</small>
        </div>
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
        {wire && <path d={wire} stroke={moved ? 'var(--add)' : 'var(--del)'} strokeDasharray={moved ? undefined : '4 4'} />}
      </svg>
    </div>
  )
}

