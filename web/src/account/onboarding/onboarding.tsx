import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { githubBranchesQuery, githubQuery, githubReposQuery, type GithubRepo } from '@/lib/queries'
import { AccountPage, AuBar } from '../au-bar'
import { reducedMotion } from '../util'
import { branchError, keyError, urlError } from './checks'
import { DEFAULT_BRANCH, NEEDS_URL, STEPS, type Access, type KeyMode, type Mode } from './onboarding.data'
import { Preview, type Bump } from './preview'
import { StepGitHub } from './step-github'
import { StepModels } from './step-models'
import { repoName, StepRepo, type BranchMode } from './step-repo'
import { StepTask } from './step-task'
import { useBumps, useScan, useSeconds } from './use-motion'
import './onboarding.css'

/** Where the chat composer picks up a note to prefill, once. */
const DRAFT_KEY = 'operon:draft'

/**
 * First-run setup in four steps: connect GitHub (the real GitHub App), pick
 * a repository and branch (the real list from GitHub), choose models, and
 * write the first task, which the chat opens with.
 */
export function OnboardingPage() {
  const navigate = useNavigate()
  const [step, setStep] = useState(1)
  const [done, setDone] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const [bumps, bump] = useBumps<Bump>()

  // 1. GitHub: the real connection. While the install runs in another tab,
  // the status is checked every few seconds and when this tab gets focus.
  const [access, setAccess] = useState<Access>('select')
  const [waiting, setWaiting] = useState(false)
  const [installErr, setInstallErr] = useState('')
  const next1 = useRef<HTMLButtonElement>(null)
  const gh = useQuery({ ...githubQuery, refetchInterval: waiting ? 3000 : false, refetchOnWindowFocus: true })
  const login = gh.data?.connected ? (gh.data.login ?? 'GitHub') : null
  const repos = useQuery({ ...githubReposQuery, enabled: login !== null })

  const wasConnected = useRef(false)
  useEffect(() => {
    if (login === null || wasConnected.current) return
    wasConnected.current = true
    bump('me')
    if (waiting) {
      setWaiting(false)
      next1.current?.focus()
    }
  }, [login, waiting, bump])

  const install = async () => {
    setInstallErr('')
    if (gh.isError) return setInstallErr("Couldn't check GitHub just now. Try again.")
    if (!gh.data) return
    if (!gh.data.app) return setInstallErr("The GitHub App isn't set up on this server yet.")
    // Open the tab now, while the click still counts, then send it to GitHub.
    const tab = window.open('', '_blank')
    setWaiting(true)
    try {
      const { url } = await api<{ url: string }>('/integrations/github/connect')
      if (tab) {
        tab.opener = null
        tab.location.href = url
      } else location.assign(url)
    } catch (e) {
      tab?.close()
      setWaiting(false)
      setInstallErr(e instanceof Error && e.message ? e.message : "Couldn't reach GitHub. Try again.")
    }
  }

  // 2. Repository and branch.
  const [find, setFind] = useState('')
  const [repo, setRepo] = useState<GithubRepo | null>(null)
  const [bm, setBm] = useState<BranchMode>('new')
  const [nbRaw, setNb] = useState(DEFAULT_BRANCH)
  const nb = nbRaw.trim()
  const [base, setBase] = useState('')
  const [ex, setEx] = useState('')
  const branches = useQuery({ ...githubBranchesQuery(repo?.full_name ?? ''), enabled: !!repo })
  const branchList = branches.data?.branches ?? (branches.isError && repo ? [repo.default_branch] : [])
  const defaultBranch = branches.data?.default ?? repo?.default_branch ?? 'main'
  const branchesKnown = branches.isSuccess || branches.isError
  const scan = useScan(repo?.full_name ?? null, 3)
  const scanned = !!repo && scan.done && branchesKnown
  const count = branches.data?.branches.length
  const tags = repo ? [repo.private ? 'Private' : 'Public', `default branch ${defaultBranch}`, count === undefined ? 'reading branches' : `${count} branches`] : []
  const baseShown = base || defaultBranch
  const exShown = ex || defaultBranch
  const nbErr = repo && bm === 'new' ? branchError(nb, branchList) : ''
  const branch = !repo ? '' : bm === 'new' ? (branchError(nb, branchList) ? '' : nb) : exShown
  const canContinue2 = !!repo && !nbErr && scanned

  const pick = (r: GithubRepo) => {
    if (repo?.full_name === r.full_name) return
    setRepo(r)
    setBase('')
    setEx('')
    bump('repo')
  }
  // The branch chip glows when the branch it shows changes to a real one.
  const lastBranch = useRef('')
  useEffect(() => {
    if (branch && branch !== lastBranch.current) bump('branch')
    lastBranch.current = branch
  }, [branch, bump])

  // 3. Models. Checked in the page only; nothing is sent or kept.
  const [km, setKm] = useState<KeyMode>('included')
  const [prov, setProv] = useState('')
  const [urlRaw, setUrl] = useState('')
  const [keyRaw, setApiKey] = useState('')
  const url = urlRaw.trim()
  const apiKey = keyRaw.trim()
  const [mode, setMode] = useState<Mode>('Auto')
  const [touched, setTouched] = useState({ key: false, url: false })
  const [show, setShow] = useState<false | true | 'all'>(false)
  const [provMissing, setProvMissing] = useState(false)
  const provRef = useRef<HTMLSelectElement>(null)
  const keyRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)
  const needsUrl = NEEDS_URL.includes(prov)
  const keyErrShown = provMissing ? 'Choose a provider first.' : show && (touched.key || show === 'all') ? keyError(apiKey) : ''
  const urlErrShown = show && (touched.url || show === 'all') ? urlError(url, needsUrl) : ''
  const keyLabel = km === 'own' ? (apiKey.length >= 20 ? `· Your key ••${apiKey.slice(-4)}` : '· Your key') : '· Included'
  const modeChanged = useRef(false)
  useEffect(() => {
    // Glow the mode chip on every change after the first render.
    if (!modeChanged.current) {
      modeChanged.current = true
      return
    }
    bump('mode')
  }, [mode, km, apiKey, bump])
  const firstKm = useRef(true)
  useEffect(() => {
    if (firstKm.current) {
      firstKm.current = false
      return
    }
    if (km === 'own') provRef.current?.focus()
  }, [km])
  const next3 = () => {
    if (km === 'own') {
      if (!prov) {
        provRef.current?.focus()
        setProvMissing(true)
        return
      }
      setShow('all')
      if (keyError(apiKey) || urlError(url, needsUrl)) {
        ;(urlError(url, needsUrl) ? urlRef : keyRef).current?.focus()
        return
      }
    }
    go(4)
  }

  // 4. First task.
  const [task, setTask] = useState('')
  const [taskErr, setTaskErr] = useState('')
  const [starting, setStarting] = useState(false)
  const seconds = useSeconds(starting)
  const startTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(startTimer.current), [])
  const t = task.trim()
  const title = t.length > 46 ? t.slice(0, 44) + '…' : t
  const start = () => {
    if (t.length < 8) return setTaskErr('Add a little more detail, even one sentence helps.')
    setStarting(true)
    bump('task')
    try {
      sessionStorage.setItem(DRAFT_KEY, t)
    } catch {
      /* storage off: the chat opens empty */
    }
    startTimer.current = setTimeout(() => void navigate({ to: '/chat' }), reducedMotion() ? 600 : 2800)
  }

  // Steps.
  const go = (n: number) => {
    setStep(n)
    setDone((d) => Math.max(d, n - 1))
  }
  const moved = useRef(false)
  useEffect(() => {
    if (!moved.current) {
      moved.current = true
      return
    }
    heading.current?.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [step])

  const name = repo ? repoName(repo) : null
  const line = !login
    ? 'Connect a repository to begin.'
    : !repo
      ? 'GitHub is connected. Now pick a repository.'
      : scanned
        ? 'Ready when you are.'
        : `The Planner is getting to know ${name}.`
  const repoNames = useMemo(() => repos.data?.repos.map(repoName), [repos.data])

  return (
    <AccountPage
      bar={
        <AuBar>
          <Link className="skip" to="/chat">
            Skip for now
          </Link>
        </AuBar>
      }
    >
      <main className="pg-onb">
        <section className="left" aria-label="Set up">
          <div className="inner">
            <ol className="steps">
              {STEPS.map((label, i) => {
                const n = i + 1
                return (
                  <li key={label} className={n === step ? 'now' : n <= done ? 'done' : undefined}>
                    <button type="button" aria-current={n === step ? 'step' : undefined} onClick={() => n <= done && n !== step && go(n)}>
                      {label}
                    </button>
                  </li>
                )
              })}
            </ol>
            <div className="mini" aria-hidden="true">
              <span className={name ? undefined : 'dash'}>{name ? <b>{name}</b> : login ? 'Pick a repository' : 'No repository'}</span>
              <span className={branch ? undefined : 'dash'}>{branch ? <b className="mono">{branch}</b> : 'No branch'}</span>
              <span>
                <b>{mode}</b> {keyLabel}
              </span>
            </div>

            {step === 1 && (
              <StepGitHub
                headingRef={heading}
                nextRef={next1}
                access={access}
                onAccess={setAccess}
                login={login}
                waiting={waiting}
                error={installErr}
                onInstall={() => void install()}
                onNext={() => go(2)}
              />
            )}
            {step === 2 && (
              <StepRepo
                headingRef={heading}
                repos={repos.isError ? null : repos.data?.repos}
                find={find}
                onFind={setFind}
                repo={repo}
                onPick={pick}
                look={{ tags, shown: scan.shown, done: scanned, count }}
                mode={bm}
                onMode={setBm}
                newBranch={nbRaw}
                shownBranch={nb}
                onNewBranch={setNb}
                base={baseShown}
                onBase={setBase}
                existing={exShown}
                onExisting={setEx}
                branches={branchList}
                defaultBranch={defaultBranch}
                error={nbErr}
                canContinue={canContinue2}
                onBack={() => go(1)}
                onNext={() => go(3)}
              />
            )}
            {step === 3 && (
              <StepModels
                headingRef={heading}
                provRef={provRef}
                urlRef={urlRef}
                keyRef={keyRef}
                km={km}
                onKm={(v) => {
                  setKm(v)
                  setShow(false)
                  setProvMissing(false)
                }}
                prov={prov}
                onProv={(v) => {
                  setProv(v)
                  setShow(false)
                  setProvMissing(false)
                }}
                url={urlRaw}
                onUrl={(v) => {
                  setUrl(v)
                  if (touched.url) setShow((s) => s || true)
                }}
                onUrlBlur={() => {
                  setTouched((x) => ({ ...x, url: !!url }))
                  setShow((s) => s || true)
                }}
                apiKey={keyRaw}
                onKey={(v) => {
                  setApiKey(v)
                  setProvMissing(false)
                  if (touched.key) setShow((s) => s || true)
                }}
                onKeyBlur={() => {
                  setTouched((x) => ({ ...x, key: !!apiKey }))
                  setShow((s) => s || true)
                }}
                keyErr={keyErrShown}
                urlErr={urlErrShown}
                mode={mode}
                onMode={setMode}
                onBack={() => go(2)}
                onNext={next3}
              />
            )}
            {step === 4 && (
              <StepTask
                headingRef={heading}
                repo={name ?? ''}
                branch={branch}
                modeLabel={mode + (km === 'own' ? ' · Your key' : '')}
                task={task}
                onTask={(v) => {
                  setTask(v)
                  setTaskErr('')
                }}
                error={taskErr}
                starting={starting}
                onBack={() => go(3)}
                onStart={start}
              />
            )}
          </div>
        </section>

        <Preview
          login={login}
          repos={repoNames}
          repo={name}
          tool={repo ? { done: scanned, count, defaultBranch } : null}
          heading={done >= 3 && name ? `What should the team build in ${name}?` : 'What should the team build today?'}
          line={line}
          branch={branch}
          mode={mode}
          keyLabel={keyLabel}
          task={task}
          run={starting ? { title, seconds } : null}
          bumps={bumps}
        />
      </main>
    </AccountPage>
  )
}
