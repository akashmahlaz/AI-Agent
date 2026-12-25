// 13. A viewer without permission: they can read the task, but the composer
// is locked. They can ask the group's admin for Member access.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { cx, DiffCard, Dock, Icon, Plan, s, Section, Status, team, Thread, TopBar, Turn, You, useTimers, type StateProps } from './parts'

export function ViewerState({ onMenu }: StateProps) {
  const { later } = useTimers()
  const dlg = useRef<HTMLDialogElement>(null)
  const why = useRef<HTMLTextAreaElement>(null)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const [sent, setSent] = useState<string | null>(null)

  useEffect(() => {
    const d = dlg.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      const t = setTimeout(() => why.current?.focus(), 50)
      return () => clearTimeout(t)
    }
    if (!open && d.open) d.close()
  }, [open])
  // The dialog closes itself too (Escape, the form's buttons).
  useEffect(() => {
    const d = dlg.current
    const onClose = () => setOpen(false)
    d?.addEventListener('close', onClose)
    return () => d?.removeEventListener('close', onClose)
  }, [])

  const ask = () => {
    setText('')
    setBad(false)
    setOpen(true)
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    if (submitter?.value === 'cancel') return
    if (text.trim().length < 8) {
      e.preventDefault()
      setBad(true)
      why.current?.focus()
      return
    }
    const role = new FormData(e.currentTarget).get('role') === 'task' ? 'this task' : 'Member access in Payments'
    later(() => setSent(role), 200)
  }

  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Rotate the payments webhook secret"
        repo="billing-api"
        extra="started by Meera Iyer"
        status={<Status tone="ok">Ready for review</Status>}
        team={team('', '', '', '')}
        review={[24, 6]}
        pr="Members can open pull requests"
      />
      <Thread>
        <You>Rotate the payments webhook secret without dropping events. Accept both secrets for one hour, then only the new one.</You>
        <Turn a="p">
          <Plan
            items={[
              ['ok', 'Read the new secret from the vault, never from code'],
              ['ok', 'Verify signatures against both secrets for one hour'],
              ['ok', 'Log which secret matched, to see when the old one goes quiet'],
            ]}
          />
        </Turn>
        <Turn a="r">
          <p>The overlap window is covered by a test that sends events signed with each secret. Ready for Meera's review.</p>
          <DiffCard
            title="Edited 3 files"
            add={24}
            del={6}
            files={[
              ['src/webhooks/verify.rs', 18, 4],
              ['src/config/secrets.rs', 4, 2],
              ['tests/webhooks_rotation.rs', 2],
            ]}
          />
        </Turn>
      </Thread>
      <Dock>
        <div className={s.lockbar}>
          <div className={s.lt} aria-hidden="true">
            Ask for a change, or @mention an agent
          </div>
          <div className={s.lr}>
            <span className={s.lockic} style={sent ? { background: 'var(--warnbg)', color: 'var(--warn)' } : undefined}>
              <Icon n={sent ? 'clock' : 'eye'} />
            </span>
            <span className={s.tx}>
              {sent ? (
                <>
                  <b>Request sent to Meera Iyer.</b> You asked for {sent}. You'll get an email and an inbox note when it's answered.
                </>
              ) : (
                <>
                  <b>You can read this task, but not steer it.</b> Viewers in Payments follow along. Members can start tasks, talk to agents and open
                  pull requests.
                </>
              )}
            </span>
            {sent ? (
              <span className={s.pend} style={{ paddingRight: 8 }}>
                <i />
                Pending
              </span>
            ) : (
              <button type="button" className={cx(s.btn, s.pri)} onClick={ask}>
                Ask for Member access
              </button>
            )}
          </div>
        </div>
        <p className={s.hint}>You're seeing this as Nikhil Rao, a Viewer in the Payments group.</p>
      </Dock>

      <dialog ref={dlg} aria-labelledby="accessTitle">
        <form method="dialog" onSubmit={submit}>
          <div className={s.dh}>
            <h3 id="accessTitle">Ask for Member access</h3>
            <p>Meera Iyer, the Payments admin, gets your request in their inbox and by email.</p>
          </div>
          <div className={s.db}>
            <div className={s.radios}>
              <label className={s.radio}>
                <input type="radio" name="role" value="member" defaultChecked />
                <span>
                  <b>Member in Payments</b>
                  <small>Start tasks, talk to agents and open pull requests for Payments repositories.</small>
                </span>
              </label>
              <label className={s.radio}>
                <input type="radio" name="role" value="task" />
                <span>
                  <b>Just this task</b>
                  <small>Comment and steer agents on this task only.</small>
                </span>
              </label>
            </div>
            <div className={s.fld}>
              <label htmlFor="why">Why do you need it?</label>
              <textarea
                ref={why}
                className={cx(s.inp, bad && s.bad)}
                id="why"
                rows={3}
                placeholder="For example: I'm on call for webhooks this week and need to follow up on this rotation."
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  if (e.target.value.trim().length >= 8) setBad(false)
                }}
              />
              {bad && <span className={s.err}>Add a sentence so Meera knows what it's for.</span>}
            </div>
          </div>
          <div className={s.df}>
            <button type="submit" className={s.btn} value="cancel" formNoValidate>
              Cancel
            </button>
            <button type="submit" className={cx(s.btn, s.pri)} value="send">
              Send request
            </button>
          </div>
        </form>
      </dialog>
    </Section>
  )
}
