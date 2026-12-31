import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { api, post } from '@/lib/api'
import { takeNext } from '@/lib/next'
import { githubQuery, githubReposQuery, providersQuery } from '@/lib/queries'
import { AccountPage, AuBar } from '../au-bar'
import { reducedMotion } from '../util'
import { STEPS, type Access, type Place } from './onboarding.data'
import { Preview, type Bump } from './preview'
import { StepGitHub } from './step-github'
import { StepStart } from './step-start'
import { useBumps } from './use-motion'
import './onboarding.css'

/**
 * First-run setup in two steps: connect GitHub (the real GitHub App, or go
 * on without), and choose where to begin. Models come with the plan, and the
 * repository and the task are chosen where every task is: on a new task.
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
    bump('repo')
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

  // 2. Where to begin, with the models the plan has.
  const [place, setPlace] = useState<Place>('browser')
  const provs = useQuery(providersQuery)
  const ours = (provs.data?.lovecode?.models ?? []).filter((m) => !m.locked)
  const start = ours.find((m) => m.id === provs.data?.lovecode?.defaultModel) ?? ours[0]

  /** Setup is finished or skipped: new-user routing stops sending them here. */
  const leave = async () => {
    await post('/account/onboarded', {}).catch(() => {})
    await navigate({ href: takeNext() ?? '/chat' })
  }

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

  // The preview lists three repositories for "Only the ones I pick", five for "All".
  const repoList = useMemo(() => repos.data?.repos.slice(0, access === 'all' ? 5 : 3).map((r) => ({ name: r.full_name.split('/').pop() ?? r.full_name, language: r.language })), [repos.data, access])

  return (
    <AccountPage
      bar={
        <AuBar>
          <button className="skip" type="button" onClick={() => void leave()}>
            Skip for now
          </button>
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
                onNone={() => go(2)}
              />
            )}
            {step === 2 && (
              <StepStart
                headingRef={heading}
                place={place}
                onPlace={setPlace}
                models={provs.data ? ours.map((m) => m.name) : null}
                ownKey={!!provs.data?.profiles.length}
                onBack={() => go(1)}
                onOpen={() => void leave()}
              />
            )}
          </div>
        </section>

        <Preview login={login} repos={repoList} model={start?.name ?? null} place={step === 2 ? place : 'browser'} bumps={bumps} />
      </main>
    </AccountPage>
  )
}
