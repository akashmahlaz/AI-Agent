import { useEffect, useRef, useState } from 'react'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import {
  AGENT_REPOS,
  KIND,
  KIND_NOTE,
  ROUTES,
  SWATCHES,
  WHEN_CHOICES,
  type Custom,
  type Effort,
  type Kind,
  type Route,
  type When,
} from './agents.data'
import type { Mark } from './marks'

// The page's dialogs: a new custom agent, a new skill, and removing a
// custom agent. They check their fields here and send nothing anywhere.

export function NewAgentDialog({
  open,
  agents,
  onClose,
  onAdd,
}: {
  open: boolean
  agents: Mark[]
  onClose: () => void
  onAdd: (a: Omit<Custom, 'k' | 'on' | 'by' | 'tasks'>) => void
}) {
  const [name, setName] = useState('')
  const [sw, setSw] = useState('p5')
  const [kind, setKind] = useState<Kind>('review')
  const [when, setWhen] = useState<When>('glob')
  const [glob, setGlob] = useState('')
  const [repos, setRepos] = useState<string[]>([])
  const [instr, setInstr] = useState('')
  const [route, setRoute] = useState<Route>('Auto')
  const [eff, setEff] = useState<Effort>('High')
  const [errs, setErrs] = useState<{ name: string; glob: boolean; repo: boolean; instr: boolean }>({ name: '', glob: false, repo: false, instr: false })
  const [wasOpen, setWasOpen] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const instrRef = useRef<HTMLTextAreaElement>(null)
  if (open && !wasOpen) {
    setWasOpen(true)
    setName('')
    setSw('p5')
    setKind('review')
    setWhen('glob')
    setGlob('')
    setRepos([])
    setInstr('')
    setRoute('Auto')
    setEff('High')
    setErrs({ name: '', glob: false, repo: false, instr: false })
  }
  if (!open && wasOpen) setWasOpen(false)
  // After showModal (which runs in the dialog's own effect), focus the name.
  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => nameRef.current?.focus())
    return () => clearTimeout(t)
  }, [open])
  const letter = (name.trim()[0] || 'A').toUpperCase()

  const submit = () => {
    const n = name.trim()
    const nErr = !n
      ? 'Give it a name your team will recognise.'
      : agents.some((a) => a.n.toLowerCase() === n.toLowerCase())
        ? `There is already an agent called ${n}.`
        : ''
    const e = { name: nErr, glob: when === 'glob' && !glob.trim(), repo: !repos.length, instr: instr.trim().length < 20 }
    setErrs(e)
    if (e.name) nameRef.current?.focus()
    else if (e.instr && !e.glob && !e.repo) instrRef.current?.focus()
    if (e.name || e.glob || e.repo || e.instr) return false
    onAdd({ n, c: sw, kind, when, glob: glob.trim(), repos, route, eff, extra: instr.trim() })
  }

  return (
    <Dialog
      open={open}
      wide
      noValidate
      title="New agent"
      sub="A specialist with its own instructions. It works in the same offline sandbox and follows the repository's rules."
      onClose={onClose}
      onSubmit={(v) => (v === 'add' ? submit() : undefined)}
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="add">
            Add to the team
          </button>
        </>
      }
    >
      <div className="form2" style={{ padding: 0 }}>
        <div className="fld">
          <label htmlFor="ag-aName">Name</label>
          <input
            ref={nameRef}
            className={cx('inp', errs.name && 'bad')}
            id="ag-aName"
            placeholder="Security reviewer"
            maxLength={28}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {errs.name && <span className="err">{errs.name}</span>}
        </div>
        <div className="fld">
          <label>Colour</label>
          <div className="swb">
            {SWATCHES.map((c, i) => (
              <button key={c} type="button" className={c} aria-pressed={sw === c} aria-label={`Colour ${i + 1}`} onClick={() => setSw(c)}>
                {letter}
              </button>
            ))}
          </div>
        </div>
        <div className="fld full">
          <label>What it does</label>
          <div className="radios">
            {(Object.keys(KIND) as Kind[]).map((k) => (
              <label key={k} className="radio" style={{ padding: '9px 12px' }}>
                <input type="radio" name="ag-role" value={k} checked={kind === k} onChange={() => setKind(k)} />
                <span>
                  <b>{KIND[k]}</b>
                  <small>{KIND_NOTE[k]}</small>
                </span>
              </label>
            ))}
          </div>
        </div>
        <div className="fld full">
          <label>When it joins</label>
          <div className="radios">
            {WHEN_CHOICES.map(([k, t, s]) => (
              <label key={k} className="radio" style={{ padding: '9px 12px' }}>
                <input type="radio" name="ag-when" value={k} checked={when === k} onChange={() => setWhen(k)} />
                <span>
                  <b>{t}</b>
                  <small>{s}</small>
                </span>
              </label>
            ))}
          </div>
          {when === 'glob' && (
            <input
              className={cx('inp mono', errs.glob && 'bad')}
              placeholder="**/auth/**, **/payments/**"
              aria-label="File patterns"
              value={glob}
              onChange={(e) => setGlob(e.target.value)}
            />
          )}
          {errs.glob && when === 'glob' && <span className="err">Add at least one file pattern, separated by commas.</span>}
        </div>
        <div className="fld full">
          <label>Repositories</label>
          <div className="pick">
            {AGENT_REPOS.map((r) => (
              <label key={r}>
                <input
                  type="checkbox"
                  value={r}
                  checked={repos.includes(r)}
                  onChange={(e) => setRepos((l) => (e.target.checked ? [...l, r] : l.filter((x) => x !== r)))}
                />
                {r}
              </label>
            ))}
          </div>
          {errs.repo && <span className="err">Choose at least one repository.</span>}
        </div>
        <div className="fld full">
          <label htmlFor="ag-aInstr">Instructions</label>
          <textarea
            ref={instrRef}
            className={cx('inp', errs.instr && 'bad')}
            id="ag-aInstr"
            rows={5}
            placeholder="Check every change to sign-in, sessions and payments. Flag secrets in code or logs, missing authorisation checks and unsafe redirects. Explain each finding with the line and a fix."
            value={instr}
            onChange={(e) => setInstr(e.target.value)}
          />
          {errs.instr && <span className="err">Write at least a sentence or two (20 characters or more) so it knows what to look for.</span>}
        </div>
        <div className="fld">
          <label htmlFor="ag-aRoute">Route</label>
          <select className="sel" id="ag-aRoute" value={route} onChange={(e) => setRoute(e.target.value as Route)}>
            {ROUTES.map(([r]) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
        <div className="fld">
          <label>Effort</label>
          <div className="seg" role="group" aria-label="Effort">
            {(['Low', 'Medium', 'High'] as Effort[]).map((e) => (
              <button key={e} type="button" aria-pressed={eff === e} onClick={() => setEff(e)}>
                {e}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  )
}

export function NewSkillDialog({
  open,
  agents,
  onClose,
  onAdd,
}: {
  open: boolean
  agents: Mark[]
  onClose: () => void
  onAdd: (s: { n: string; d: string; who: string; steps: string[] }) => void
}) {
  const [n, setN] = useState('')
  const [w, setW] = useState('')
  const [steps, setSteps] = useState('')
  const [who, setWho] = useState<string[]>(['C'])
  const sRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => sRef.current?.focus())
    return () => clearTimeout(t)
  }, [open])
  const [errs, setErrs] = useState({ n: false, w: false, steps: false })
  const [wasOpen, setWasOpen] = useState(false)
  if (open && !wasOpen) {
    setWasOpen(true)
    setN('')
    setW('')
    setSteps('')
    setWho(['C'])
    setErrs({ n: false, w: false, steps: false })
  }
  if (!open && wasOpen) setWasOpen(false)
  return (
    <Dialog
      open={open}
      className="setup-dlg"
      noValidate
      title="Add a skill"
      sub="Agents read the description to decide when to load it, then follow the steps."
      onClose={onClose}
      onSubmit={(v) => {
        if (v !== 'add') return
        const e = { n: !n.trim(), w: !w.trim(), steps: !steps.trim() }
        setErrs(e)
        if (e.n || e.w || e.steps) return false
        onAdd({ n: n.trim(), d: w.trim(), who: who.join('') || 'C', steps: steps.split('\n').map((x) => x.trim()).filter(Boolean) })
      }}
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="add">
            Add skill
          </button>
        </>
      }
    >
      <div className="fld">
        <label htmlFor="ag-sName">Name</label>
        <input ref={sRef} className={cx('inp', errs.n && 'bad')} id="ag-sName" placeholder="Add a payment method" value={n} onChange={(e) => setN(e.target.value)} />
        {errs.n && <span className="err">Give it a short name.</span>}
      </div>
      <div className="fld">
        <label htmlFor="ag-sWhen">When to use it</label>
        <input
          className={cx('inp', errs.w && 'bad')}
          id="ag-sWhen"
          placeholder="When a task adds or changes a way to pay at checkout"
          value={w}
          onChange={(e) => setW(e.target.value)}
        />
        {errs.w && <span className="err">Say when an agent should reach for it.</span>}
      </div>
      <div className="fld">
        <label htmlFor="ag-sSteps">Steps</label>
        <textarea
          className={cx('inp mono', errs.steps && 'bad')}
          id="ag-sSteps"
          rows={5}
          placeholder={'1. Add the method to src/checkout/methods.ts\n2. Gate it behind a feature flag\n3. Add tests for success, decline and timeout'}
          value={steps}
          onChange={(e) => setSteps(e.target.value)}
        />
        {errs.steps && <span className="err">Add the steps, one per line.</span>}
      </div>
      <div className="fld">
        <label>Who can use it</label>
        <div className="pick">
          {agents.map((a) => (
            <label key={a.k}>
              <input
                type="checkbox"
                value={a.k}
                checked={who.includes(a.k)}
                onChange={(e) => setWho((l) => (e.target.checked ? [...l, a.k] : l.filter((x) => x !== a.k)))}
              />
              {a.n}
            </label>
          ))}
        </div>
      </div>
    </Dialog>
  )
}

export function RemoveDialog({ a, onClose, onGo }: { a: Custom | null; onClose: () => void; onGo: () => void }) {
  return (
    <Dialog
      open={a != null}
      className="setup-dlg"
      title={a ? `Remove ${a.n}?` : ''}
      sub="It leaves the team at once. Tasks it is part of now finish without it. Its past reviews stay in each task."
      onClose={onClose}
      onSubmit={(v) => {
        if (v === 'go') onGo()
      }}
      actions={
        <>
          <button className="btn" value="cancel">
            Cancel
          </button>
          <button className="btn redfill" value="go">
            Remove
          </button>
        </>
      }
    />
  )
}
