// /mobile: the phone app storyboard (site/mobile.html). Seven phone screens
// in frames tell one morning's story; everything in the phones works (tap,
// choose, slide), and "Play the story" walks through it, tapping for you.
// Each screen is a real component in ./screens, ready for the phone app.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Menu } from '@/components/icons'
import { reducedMotion } from '@/app/ui-kit/cx'
import { getUser } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { useSidebar } from '@/lib/sidebar'
import { route } from '@/app/org/routes'
import { SHOTS } from './mobile.data'
import { c, TapContext, wait, type Tap } from './parts'
import { AnswerScreen, type AnswerHandle } from './screens/answer'
import { HomeScreen, type HomeHandle } from './screens/home'
import { InboxScreen, type InboxHandle } from './screens/inbox'
import { LockScreen, type LockHandle } from './screens/lock'
import { ReviewScreen, type ReviewHandle } from './screens/review'
import { SettingsScreen, type SettingsHandle } from './screens/settings'
import { ThreadScreen, type ThreadHandle } from './screens/thread'
import { setTheme } from './theme'
import s from './mobile.module.css'

export function MobilePage() {
  const sidebar = useSidebar()
  const user = getUser()
  const userName = user?.display_name ?? user?.name ?? 'Akashdeep'

  const root = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLElement>(null)
  const shots = useRef<(HTMLElement | null)[]>([])
  const lock = useRef<LockHandle>(null)
  const home = useRef<HomeHandle>(null)
  const thread = useRef<ThreadHandle>(null)
  const answer = useRef<AnswerHandle>(null)
  const review = useRef<ReviewHandle>(null)
  const inbox = useRef<InboxHandle>(null)
  const settings = useRef<SettingsHandle>(null)

  // Reset gives every screen a new key, so each starts from its first state.
  const [run, setRun] = useState(0)
  const [badge, setBadge] = useState(3)
  const [cur, setCur] = useState(1)
  const [playing, setPlaying] = useState(false)
  const playingRef = useRef(false)
  const runId = useRef(0)
  const [taps, setTaps] = useState<Record<number, Tap[]>>({})
  const tapId = useRef(0)

  const narrow = () => (root.current?.clientWidth ?? 1000) <= 760
  const offset = (el: HTMLElement) => el.offsetLeft - (strip.current?.offsetLeft ?? 0)

  const go = useCallback((i: number, smooth = true) => {
    const el = shots.current[i - 1]
    const st = strip.current
    if (!el || !st) return
    const behavior = smooth && !reducedMotion() ? 'smooth' : 'auto'
    if (narrow()) el.scrollIntoView({ behavior, block: 'start' })
    else st.scrollTo({ left: offset(el) - 48, behavior })
    setCur(i)
  }, [])

  // A ring where the story taps, drawn in the screen's own (unzoomed) pixels.
  const tapAt = (shot: number, el: HTMLElement | null | undefined) => {
    const scr = el?.closest<HTMLElement>('.' + s.scr)
    const fig = shots.current[shot - 1]
    if (!el || !scr || !fig) return
    const z = parseFloat(getComputedStyle(fig).getPropertyValue('--z')) || 1
    const r = el.getBoundingClientRect()
    const b = scr.getBoundingClientRect()
    const t: Tap = { id: ++tapId.current, x: (r.left + r.width / 2 - b.left) / z, y: (r.top + r.height / 2 - b.top) / z }
    setTaps((m) => ({ ...m, [shot]: [...(m[shot] ?? []), t] }))
    setTimeout(() => setTaps((m) => ({ ...m, [shot]: (m[shot] ?? []).filter((x) => x.id !== t.id) })), 800)
  }

  const stop = useCallback(() => {
    playingRef.current = false
    runId.current++
    setPlaying(false)
  }, [])
  useEffect(() => () => void runId.current++, [])

  const resetAll = () => {
    setRun((r) => r + 1)
    setBadge(3)
  }

  const play = async () => {
    if (playingRef.current) return stop()
    resetAll()
    playingRef.current = true
    setPlaying(true)
    const id = ++runId.current
    const reduce = reducedMotion()
    const w = (ms: number) => wait(ms, reduce)
    const alive = () => playingRef.current && id === runId.current
    const step = async (i: number, fn: () => Promise<void>) => {
      if (!alive()) return
      go(i)
      await w(900)
      if (alive()) await fn()
    }
    await step(1, async () => {
      tapAt(1, lock.current?.notif())
      await w(250)
      lock.current?.expand()
      await w(1500)
      tapAt(1, lock.current?.openAction())
      await w(700)
    })
    await step(2, async () => {
      await w(800)
      tapAt(2, home.current?.upiRow())
      await w(700)
    })
    await step(3, async () => {
      thread.current?.pause()
      for (let k = 0; k < 2 && alive(); k++) {
        thread.current?.step()
        await w(1300)
      }
      thread.current?.resume()
    })
    await step(4, async () => {
      await w(500)
      tapAt(4, answer.current?.option(0))
      answer.current?.pick(0)
      await w(900)
      tapAt(4, answer.current?.sendButton())
      await w(200)
      answer.current?.send()
      await w(1800)
    })
    await step(5, async () => {
      await w(700)
      tapAt(5, review.current?.knob())
      await review.current?.auto()
      await w(1500)
    })
    await step(6, async () => {
      for (let i = 0; i < 3; i++) {
        if (!alive()) return
        await w(600)
        const y = inbox.current?.yesButton(i)
        tapAt(6, y)
        y?.click()
        await w(900)
      }
      await w(800)
    })
    await step(7, async () => {
      await w(700)
      tapAt(7, settings.current?.doneSwitch())
      settings.current?.turnOn('done')
      await w(1400)
    })
    if (alive()) {
      await w(400)
      stop()
      setCur(7)
    }
  }

  // Scrolling the strip by hand moves the step marker.
  useEffect(() => {
    const st = strip.current
    if (!st) return
    const onScroll = () => {
      if (playingRef.current) return
      const i = shots.current.findIndex((el) => el && offset(el) - 48 >= st.scrollLeft - 40)
      setCur(Math.max(1, i + 1))
    }
    st.addEventListener('scroll', onScroll, { passive: true })
    return () => st.removeEventListener('scroll', onScroll)
  }, [])

  // Arrow keys move between screens (not while typing or sliding).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[role=slider],dialog')) return
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        go(Math.min(SHOTS.length, cur + 1))
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        go(Math.max(1, cur - 1))
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [cur, go])

  const screens = [
    <LockScreen key={'1-' + run} ref={lock} onOpenTask={() => go(4)} />,
    <HomeScreen key={'2-' + run} ref={home} badge={badge} onGo={go} />,
    <ThreadScreen key={'3-' + run} ref={thread} />,
    <AnswerScreen key={'4-' + run} ref={answer} />,
    <ReviewScreen key={'5-' + run} ref={review} />,
    <InboxScreen key={'6-' + run} ref={inbox} onCount={setBadge} />,
    <SettingsScreen key={'7-' + run} ref={settings} badge={badge} name={userName} />,
  ]

  return (
    <div className={s.root} ref={root}>
      <header className={s.head}>
        <div className={s.top}>
          <button
            type="button"
            className={s.iconbtn}
            aria-label="Switch light or dark"
            onClick={() => setTheme(!document.documentElement.classList.contains('dark'))}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M13.5 9.5A5.5 5.5 0 016.5 2.5a5.5 5.5 0 107 7z" />
            </svg>
          </button>
          <Link className={s.btn} to="/chat">
            Open the desktop app
          </Link>
        </div>
        <div className={s.intro}>
          <div className={s.brandrow}>
            <button type="button" className={c('iconbtn', 'menu')} aria-label="Open sidebar" onClick={sidebar.show}>
              <Menu />
            </button>
            <Link className={s.brand} to="/chat">
              <span className={s.mark} />
              <span>{NAME}</span>
              <small>Phone app · storyboard</small>
            </Link>
          </div>
          <h1>One morning, from the train.</h1>
          <p className={s.lead}>
            An agent needs a decision. You answer from the lock screen, read the change, open the pull request and clear your inbox, all before you reach the office. The team keeps
            working in the cloud the whole time.
          </p>
        </div>
        <div className={s.ctrl}>
          <div className={s.steps} aria-label="Go to screen">
            {SHOTS.map((_, i) => (
              <button key={i} type="button" className={cur === i + 1 ? s.on : undefined} aria-label={`Screen ${i + 1}`} onClick={() => go(i + 1)}>
                {String(i + 1).padStart(2, '0')}
              </button>
            ))}
          </div>
          <button type="button" className={c('btn', 'pri')} onClick={() => void play()}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M4 2.5v11l9.5-5.5z" />
            </svg>
            <span>{playing ? 'Stop' : 'Play the story'}</span>
          </button>
          <button
            type="button"
            className={s.btn}
            onClick={() => {
              stop()
              resetAll()
              go(1)
            }}
          >
            Reset
          </button>
        </div>
      </header>

      <main className={c('strip', playing && 'playing')} ref={strip}>
        {SHOTS.map((shot, i) => (
          <figure
            key={i}
            className={c('shot', cur === i + 1 && 'lit')}
            ref={(el) => {
              shots.current[i] = el
            }}
          >
            <div className={s.phone}>
              <TapContext.Provider value={taps[i + 1] ?? NO_TAPS}>{screens[i]}</TapContext.Provider>
            </div>
            <figcaption>
              <span className={s.n}>
                <i />
                {shot.n}
              </span>
              <b>{shot.title}</b>
              <p>{shot.text}</p>
            </figcaption>
          </figure>
        ))}
      </main>

      <div className={s.legend}>
        <span>
          <kbd>←</kbd>
          <kbd>→</kbd> move between screens
        </span>
        <span>Everything in the phones works: tap, choose, slide.</span>
        <span>
          See the same work on the desktop in{' '}
          <Link to="/chat" style={{ textDecoration: 'underline' }}>
            the main window
          </Link>
          ,{' '}
          <Link to="/review/$id" params={{ id: 'sample' }} style={{ textDecoration: 'underline' }}>
            review
          </Link>{' '}
          and{' '}
          <Link to={route('/inbox')} style={{ textDecoration: 'underline' }}>
            inbox
          </Link>
          .
        </span>
      </div>
    </div>
  )
}

const NO_TAPS: Tap[] = []
