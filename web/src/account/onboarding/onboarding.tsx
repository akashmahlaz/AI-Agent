import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { api, post } from '@/lib/api'
import { githubBranchesQuery, githubQuery, githubReposQuery, providersQuery, type GithubRepo } from '@/lib/queries'
import { reasoningFor } from '@/lib/reasoning'
import { createRun } from '@/lib/stream'
import { AccountPage, AuBar } from '../au-bar'
import { reducedMotion } from '../util'
import { branchError, keyError, urlError } from './checks'
import { DEFAULT_BRANCH, MODE_LEVEL, MODE_PREF, NEEDS_URL, STEPS, type Access, type KeyMode, type Mode, type RepoProfile } from './onboarding.data'
import { Preview, type Bump } from './preview'
import { StepGitHub } from './step-github'
import { StepModels } from './step-models'
import { repoName, StepRepo, type BranchMode } from './step-repo'
import { StepTask } from './step-task'
import { useBumps, useScan, useSeconds } from './use-motion'
import './onboarding.css'

/** Setup is finished or skipped: new-user routing stops sending them here. */
const markOnboarded = () => post('/account/onboarded', {}).catch(() => {})

/**
 * First-run setup in four steps: connect GitHub (the real GitHub App), pick
 * a repository and branch (the real list from GitHub, read for its stack and
 * ideas), choose models (a key is saved, the mode becomes the default), and
 * write the first task, which really starts with that repository, branch
 * and mode.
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
  // The access radio shows what GitHub actually has once it's connected;
  // changing it then opens the app's settings on GitHub, where it's decided.
  const selection = repos.data?.repositorySelection
  useEffect(() => {
    if (selection) setAccess(selection === 'all' ? 'all' : 'select')
  }, [selection])
  const chooseAccess = (a: Access) => {
    setAccess(a)
    const manage = gh.data?.manageUrl
    if (login !== null && manage && selection && (selection === 'all') !== (a === 'all')) {
      window.open(manage, '_blank', 'noopener')
      setWaiting(true)
      void repos.refetch()
    }
  }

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
  // The first look: languages, files, tests and CI from the repository itself.
  const profile = useQuery({
    queryKey: ['repo-profile', repo?.full_name],
    queryFn: () => api<RepoProfile>(`/integrations/github/profile?repo=${encodeURIComponent(repo!.full_name)}`),
    enabled: !!repo,
    staleTime: 10 * 60_000,
    retry: 0,
  })
  const prof = profile.data
  const scan = useScan(repo?.full_name ?? null, prof ? Math.min(4, prof.stack.length) + 3 : 3)
  const scanned = !!repo && scan.done && branchesKnown && (profile.isSuccess || profile.isError)
  const count = branches.data?.branches.length
  const tags = !repo
    ? []
    : prof
      ? [...prof.stack, `${prof.files.toLocaleString('en-US')}${prof.filesExact ? '' : '+'} files`, prof.tests ? `${prof.tests} test files` : 'no tests yet', prof.ci ? `CI: ${prof.ci} workflow${prof.ci > 1 ? 's' : ''}` : 'no CI']
      : [repo.private ? 'Private' : 'Public', `default branch ${defaultBranch}`, count === undefined ? 'reading branches' : `${count} branches`]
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

  // 3. Models. A key is saved on Continue (POST /providers); the mode is the default for new tasks.
  const [km, setKm] = useState<KeyMode>('included')
  const provs = useQuery(providersQuery)
  const included = provs.data ? (provs.data.lovecode?.models ?? []).filter((m) => !m.locked).map((m) => m.name) : provs.isError ? [] : null
  useEffect(() => {
    if (included?.length === 0) setKm('own')
  }, [included?.length])
  const [prov, setProv] = useState('')
  const [urlRaw, setUrl] = useState('')
  const [keyRaw, setApiKey] = useState('')
  const url = urlRaw.trim()
  const apiKey = keyRaw.trim()
  const [mode, setMode] = useState<Mode>('Auto')
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState('')
  // Start from the mode already saved, if there is one.
  useEffect(() => {
    void api<{ defaultEffort?: string }>('/preferences')
      .then((p) => setMode(p.defaultEffort === 'fast' ? 'Fast' : p.defaultEffort === 'deep' ? 'Deep' : 'Auto'))
      .catch(() => {})
  }, [])
  const [touched, setTouched] = useState({ key: false, url: false })
  const [show, setShow] = useState<false | true | 'all'>(false)
  const [provMissing, setProvMissing] = useState(false)
  const provRef = useRef<HTMLSelectElement>(null)
  const keyRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)
  const needsUrl = NEEDS_URL.includes(prov)
  const keyErrShown = provMissing ? 'Choose a provider first.' : show && (touched.key || show === 'all') ? keyError(apiKey) || saveErr : saveErr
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
    if (km === 'own' && included?.length) provRef.current?.focus()
  }, [km])
  const next3 = async () => {
    if (saving) return
    setSaveErr('')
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
    setSaving(true)
    try {
      if (km === 'own') {
        // Custom endpoints are saved under their host, like Settings does.
        const provider = needsUrl ? 'custom-' + (new URL(url).host.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'endpoint') : prov
        await post('/providers', { provider, apiKey, baseUrl: needsUrl ? url : undefined })
      } else {
        const ours = provs.data?.lovecode?.defaultModel
        if (ours && provs.data?.defaultModel !== ours) await post('/providers', { action: 'set-default', model: ours })
      }
      void provs.refetch()
      await api('/preferences', { method: 'PUT', body: JSON.stringify({ defaultEffort: MODE_PREF[mode] }) })
      go(4)
    } catch (e) {
      setSaveErr(e instanceof Error && e.message ? e.message : "Couldn't save the key. Check it and try again.")
      setShow('all')
      keyRef.current?.focus()
    } finally {
      setSaving(false)
    }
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
  const start = async () => {
    if (t.length < 8) return setTaskErr('Add a little more detail, even one sentence helps.')
    setStarting(true)
    bump('task')
    const began = Date.now()
    try {
      // The run uses the default model; effort is sent only to models that take it.
      const { defaultModel } = await api<{ defaultModel?: string }>('/providers').catch(() => ({ defaultModel: undefined }))
      const run = await createRun({
        prompt: t,
        ...(repo && { repo: repo.full_name, branch: bm === 'new' ? baseShown : exShown, work_branch: bm === 'new' ? nb : undefined }),
        reasoning_level: defaultModel ? reasoningFor(defaultModel, MODE_LEVEL[mode]) : undefined,
      })
      await markOnboarded()
      // Let the preview's run play for a moment before the real thread opens.
      const wait = Math.max(0, (reducedMotion() ? 600 : 2800) - (Date.now() - began))
      startTimer.current = setTimeout(() => void navigate({ to: '/chat/$id', params: { id: run.conversation_id }, search: { run: run.run_id } }), wait)
    } catch (e) {
      setStarting(false)
      setTaskErr(e instanceof Error && e.message ? e.message : "Couldn't start the task. Try again.")
    }
  }

  // Steps.
  const go = (n: number) => {
    setStep(n)
    setDone((d) => Math.max(d, n - 1))
  }
  const noRepo = () => {
    setRepo(null)
    go(3)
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
  const line = step > 2 && !repo
    ? 'Ready when you are.'
    : !login
    ? 'Connect a repository to begin.'
    : !repo
      ? 'GitHub is connected. Now pick a repository.'
      : scanned
        ? 'Ready when you are.'
        : `Getting to know ${name}.`
  // The preview lists three repositories for "Only the ones I pick", five for "All".
  const repoList = useMemo(() => repos.data?.repos.slice(0, access === 'all' ? 5 : 3).map((r) => ({ name: repoName(r), language: r.language })), [repos.data, access])

  return (
    <AccountPage
      bar={
        <AuBar>
          <Link className="skip" to="/chat" onClick={() => void markOnboarded()}>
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
                onAccess={chooseAccess}
                login={login}
                waiting={waiting}
                error={installErr}
                onInstall={() => void install()}
                onNext={() => go(2)}
                onNone={noRepo}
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
                look={{ tags, shown: scan.shown, done: scanned, count, files: prof?.files }}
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
                onRetry={() => void repos.refetch()}
                onNone={noRepo}
              />
            )}
            {step === 3 && (
              <StepModels
                headingRef={heading}
                included={included}
                onLater={() => go(4)}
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
                onBack={() => go(repo || login ? 2 : 1)}
                onNext={() => void next3()}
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
                onStart={() => void start()}
                ideas={prof?.ideas}
              />
            )}
          </div>
        </section>

        <Preview
          login={login}
          repos={repoList}
          repo={name}
          tool={repo ? { done: scanned, count, defaultBranch, files: prof?.files, stack: prof?.stack } : null}
          heading={done >= 3 && name ? `What are we building in ${name}?` : 'What are we building today?'}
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
