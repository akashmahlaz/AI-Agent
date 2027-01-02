// The launch line at the top of a project: where its code is, the values it
// needs, where it runs and where it is live. Each step opens to what can be
// done about it.
import './launch.css'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import * as Ic from '@/components/icons'
import { targetName } from '@/app/hosts/data'
import { bare, type Project } from './data'

export type StepId = 'code' | 'secrets' | 'runs' | 'live'
export type Mark = 'ok' | 'warn' | ''
export interface Step {
  id: StepId
  label: string
  value: string
  note: string
  mark: Mark
}

export function stepsOf(p: Project, site: Project['site'], asked: boolean, going: boolean): Step[] {
  const all = (p.values ?? []).filter((v) => !v.skipped && (v.needed || v.own || v.live))
  const left = all.filter((v) => v.left).length
  const failing = p.environment === 'fail'
  const to = p.hosts.filter((h) => h !== 'hook')
  return [
    { id: 'code', label: 'Code', value: p.repo ? 'GitHub' : 'In your account', note: p.repo ?? 'Put it on GitHub any time', mark: 'ok' },
    { id: 'secrets', label: 'Secrets', value: all.length ? (left ? `${all.length - left} of ${all.length} ready` : `${all.length} ready`) : p.looked ? 'None needed' : 'None yet', note: left ? `${left} to add` : all.length ? 'Nothing missing' : p.looked ? 'The code asks for none' : 'Found when a task runs', mark: left ? 'warn' : all.length || p.looked ? 'ok' : '' },
    { id: 'runs', label: 'Runs on', value: p.runner === 'cloud' ? 'lovecode' : 'Your runners', note: failing ? 'Setup is failing' : p.runner === 'first' ? 'Then lovecode' : p.runner === 'only' ? 'Never elsewhere' : 'Nothing to set up', mark: failing ? 'warn' : 'ok' },
    {
      id: 'live',
      label: 'Live at',
      value: going && !site ? 'Going live' : site?.host ?? (site ? 'On the web' : asked ? 'Not live yet' : 'Not known'),
      note: going ? 'Publishing now' : site?.url ? bare(site.url) : to.length ? `Ready: ${[...new Set(to.map((h) => (h.startsWith('custom:') ? 'your own host' : targetName(h))))].join(', ')}` : 'Connect a host',
      mark: site ? 'ok' : '',
    },
  ]
}

export function LaunchLine({ steps, open, onOpen, children }: { steps: Step[]; open: StepId | null; onOpen: (s: StepId | null) => void; children: ReactNode }) {
  return (
    <section className="lline" aria-label="From code to live">
      <div className="lsteps">
        {steps.map((s, i) => (
          <button type="button" key={s.id} className="lstep" aria-expanded={open === s.id} aria-controls="lpanel" onClick={() => onOpen(open === s.id ? null : s.id)}>
            <span className={`dot ${s.mark}`} aria-hidden>
              {s.mark === 'ok' ? <Ic.Check /> : s.mark === 'warn' ? '!' : i + 1}
            </span>
            <span className="k">{s.label}</span>
            <span className="v">{s.value}</span>
            <span className={s.mark === 'warn' ? 'n warn' : 'n'}>{s.note}</span>
          </button>
        ))}
      </div>
      <div id="lpanel" className={open ? 'lpanel' : undefined}>
        {open && children}
      </div>
    </section>
  )
}

/** The same line, small: what is done and what isn't, and the way there. */
export function MiniLine({ project, left, live }: { project: string; left: number; live: boolean }) {
  const at: [string, Mark][] = [
    ['Code', 'ok'],
    ['Secrets', left ? 'warn' : 'ok'],
    ['Runs on', 'ok'],
    ['Live', live ? 'ok' : ''],
  ]
  return (
    <Link className="lmini" to="/projects/$id" params={{ id: project }} aria-label={`Open the project. ${left ? `${left} ${left === 1 ? 'secret' : 'secrets'} to add.` : 'Nothing is missing.'}`}>
      {at.map(([name, mark], i) => (
        <span key={name} style={i ? { flex: 1 } : undefined}>
          {i > 0 && <i />}
          <b className={mark} />
          {name}
        </span>
      ))}
    </Link>
  )
}
