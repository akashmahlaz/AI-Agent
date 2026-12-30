import { NAME } from '@/lib/brand'
import { Logo } from '@/components/logo'
import { useRef, type KeyboardEvent, type Ref } from 'react'
import { Link } from '@tanstack/react-router'
import type { GithubRepo } from '@/lib/queries'
import { Check, Lock, RepoBook, Search } from '../icons'
import { langColor, updatedAgo } from './onboarding.data'
import { Radio, Step } from './parts'

export type BranchMode = 'new' | 'existing'

export const repoName = (r: GithubRepo) => r.full_name.split('/')[1] ?? r.full_name

interface Props {
  headingRef: Ref<HTMLHeadingElement>
  /** undefined while loading, null when the list couldn't be loaded. */
  repos: GithubRepo[] | undefined | null
  find: string
  onFind: (v: string) => void
  repo: GithubRepo | null
  onPick: (r: GithubRepo) => void
  look: { tags: string[]; shown: number; done: boolean; count?: number; files?: number }
  mode: BranchMode
  onMode: (m: BranchMode) => void
  newBranch: string
  /** The name as it will be used (trimmed). */
  shownBranch: string
  onNewBranch: (v: string) => void
  base: string
  onBase: (v: string) => void
  existing: string
  onExisting: (v: string) => void
  branches: string[]
  defaultBranch: string
  error: string
  canContinue: boolean
  onBack: () => void
  onNext: () => void
  /** Loads the list again after it failed. */
  onRetry: () => void
  /** Goes on without a repository. */
  onNone: () => void
}

/** Step 2: pick a repository the app can see, and the branch the team works on. */
export function StepRepo(p: Props) {
  const list = p.repos ? p.repos.filter((r) => r.full_name.toLowerCase().includes(p.find.trim().toLowerCase())) : []
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  // Up and down move between repositories, as in a radio group.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const bs = buttons.current.filter((b): b is HTMLButtonElement => !!b)
    const i = bs.indexOf(document.activeElement as HTMLButtonElement)
    if (i < 0) return
    e.preventDefault()
    bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus()
  }
  const name = p.repo ? repoName(p.repo) : ''

  return (
    <Step n={2} title="Pick a repository." headingRef={p.headingRef} sub="The team reads it first, so it knows your stack, your tests and how you like things done.">
      <div className="block">
        <div className="find">
          <Search />
          <input className="input" value={p.find} onChange={(e) => p.onFind(e.target.value)} placeholder="Find a repository" aria-label="Find a repository" autoComplete="off" spellCheck={false} />
          {!!p.repos?.length && <span className="n">{p.find.trim() ? `${list.length} of ${p.repos.length}` : p.repos.length}</span>}
        </div>
        <div className="repos" role="radiogroup" aria-label="Repositories" onKeyDown={onKeyDown}>
          {p.repos === undefined ? (
            <div className="none" role="status">Loading your repositories…</div>
          ) : p.repos === null ? (
            <div className="none">Couldn't load your repositories.{' '}
              <button type="button" className="ulink" onClick={p.onRetry}>
                Try again
              </button>
            </div>
          ) : list.length === 0 ? (
            <div className="none">
              {p.repos.length === 0 ? "The app can't see any repositories yet. " : `No repository called “${p.find}”. `}
              <Link className="ulink" to="/integrations" search={{ open: 'github' }}>
                Manage GitHub access
              </Link>
            </div>
          ) : (
            list.map((r, i) => (
              <button
                key={r.full_name}
                ref={(el) => {
                  buttons.current[i] = el
                }}
                type="button"
                className="repo"
                role="radio"
                aria-checked={p.repo?.full_name === r.full_name}
                onClick={() => p.onPick(r)}
              >
                <RepoBook />
                <span>
                  <b>
                    {repoName(r)} {r.private && <Lock className="lk" size={12} stroke={1.7} label="Private" />}
                  </b>
                  <small>
                    <i style={{ background: langColor(r.language, i) }} />
                    {[r.full_name.split('/')[0], r.language, updatedAgo(r.pushed_at ?? r.updated_at)].filter(Boolean).join(' · ')}
                  </small>
                </span>
                <Check className="ck" stroke={2.2} />
              </button>
            ))
          )}
        </div>
        <div className={p.repo ? 'look on' : 'look'} aria-live="polite">
          {p.repo && (
            <>
              <div className="who">
                <Logo size={20} />
                <span>
                  <b>{NAME}</b> {p.look.done ? (p.look.files !== undefined ? `read ${name} · ${p.look.files.toLocaleString('en-US')} files` : `read ${name} · ${p.look.count ?? 0} branches`) : `is reading ${name}`}
                </span>
                {!p.look.done && <span className="spin" aria-hidden="true" />}
              </div>
              <div className="tags">
                {p.look.tags.map((t, i) => (
                  <span key={i} className={i < p.look.shown ? 'in' : undefined}>
                    {t}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div className={p.repo ? 'block' : 'block disabled-block'}>
        <div className="lab">
          Where should the work go? <small>{p.mode === 'new' ? 'Your default branch stays untouched.' : 'Commits go on top of this branch.'}</small>
        </div>
        <div className="seg" role="group" aria-label="Branch choice">
          <button type="button" aria-pressed={p.mode === 'new'} onClick={() => p.onMode('new')}>
            New branch
          </button>
          <button type="button" aria-pressed={p.mode === 'existing'} onClick={() => p.onMode('existing')}>
            Existing branch
          </button>
        </div>
        <div hidden={p.mode !== 'new'}>
          <div className="brow">
            <input
              className="input"
              value={p.newBranch}
              onChange={(e) => p.onNewBranch(e.target.value)}
              aria-label="New branch name"
              spellCheck={false}
              autoComplete="off"
              aria-describedby="bErr"
              aria-invalid={p.error ? true : undefined}
            />
            <select className="input" aria-label="Create from" value={p.base} onChange={(e) => p.onBase(e.target.value)}>
              {p.branches.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </div>
          <p className={p.error ? 'err on' : 'err'} id="bErr" role="alert">
            {p.error}
          </p>
          <p className="okline" hidden={!!p.error}>
            Creates <span className="mono">{p.shownBranch}</span> from <span className="mono">{p.base}</span> when the first task starts.
          </p>
        </div>
        <div hidden={p.mode !== 'existing'}>
          <div className="blist" role="radiogroup" aria-label="Existing branches">
            {p.branches.map((b) => (
              <Radio key={b} name="ex" value={b} checked={b === p.existing} onChange={() => p.onExisting(b)} title={b} tag={b === p.defaultBranch ? 'default' : undefined} />
            ))}
          </div>
        </div>
      </div>

      <div className="foot">
        <button className="btn ghost" type="button" onClick={p.onBack}>
          Back
        </button>
        <button className="btn ghost next" type="button" onClick={p.onNone}>
          No repository
        </button>
        <button className="btn" type="button" disabled={!p.canContinue} onClick={p.onNext}>
          Continue
        </button>
      </div>
    </Step>
  )
}
