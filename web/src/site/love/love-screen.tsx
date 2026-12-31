import './love.css'
import { memo, useEffect, useRef, useState } from 'react'

/** What a recording holds. Rows that look the same are kept once; a frame
    names its rows by number. */
type Style = { c?: string; g?: string; b?: number; u?: number; r?: number }
type Frame = [at: number, x: number, y: number, rows: number[]]
type Recording = { cols: number; rows: number; styles: Style[]; lines: (number | string)[][]; scenes: Record<string, Frame[]> }

export type Scene = 'fix' | 'diff' | 'ask' | 'undo' | 'away' | 'back'

const NARROW = '(max-width:680px)'
/** How long the end of a scene stands before what comes next. */
const REST = 2200

/** love's own screen, played from a recording of the program. It plays while
    it is in view, can be paused, and stands still for who wants less motion. */
export function LoveScreen({ scene, take = 0, about, onEnd }: { scene: Scene; take?: number; about: string; onEnd?: () => void }) {
  const [rec, setRec] = useState<Recording>()
  const [at, setAt] = useState(0)
  const [paused, setPaused] = useState(() => matchMedia('(prefers-reduced-motion:reduce)').matches)
  const [seen, setSeen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const ended = useRef(onEnd)
  ended.current = onEnd

  useEffect(() => {
    const m = matchMedia(NARROW)
    let live = true
    const load = () =>
      void (m.matches ? import('./narrow.json') : import('./wide.json')).then((r) => {
        if (live) setRec(r.default as unknown as Recording)
      })
    load()
    m.addEventListener('change', load)
    return () => {
      live = false
      m.removeEventListener('change', load)
    }
  }, [])

  useEffect(() => {
    if (!box.current) return
    const io = new IntersectionObserver(([e]) => setSeen(!!e?.isIntersecting), { threshold: 0.35 })
    io.observe(box.current)
    return () => io.disconnect()
  }, [])

  // Another scene, or the same one again, begins at its first frame.
  const [now, setNow] = useState({ scene, take })
  if (now.scene !== scene || now.take !== take) {
    setNow({ scene, take })
    setAt(0)
    if (now.take !== take) setPaused(false)
  }

  const frames = rec?.scenes[scene]
  const last = (frames?.length ?? 1) - 1
  const done = at >= last
  useEffect(() => {
    if (!frames || paused || !seen) return
    const wait = done ? REST : frames[at + 1]![0] - frames[at]![0]
    const t = setTimeout(() => (done ? ended.current?.() : setAt(at + 1)), wait)
    return () => clearTimeout(t)
  }, [frames, at, paused, seen, done])

  // Who paused before it began sees how it ends.
  const frame = frames?.[paused && at === 0 ? last : Math.min(at, last)]
  const again = done || (paused && at === 0)
  const press = () => {
    if (again) {
      setAt(0)
      setPaused(false)
    } else setPaused(!paused)
  }
  return (
    <div className="love-tv" ref={box}>
      <div className="love-bar">
        <span>~/till, a recorded demo</span>
        <button type="button" onClick={press}>
          {again ? 'Play again' : paused ? 'Play' : 'Pause'}
        </button>
      </div>
      <div className="love-rows" role="img" aria-label={about}>
        {rec && frame
          ? frame[3].map((n, i) => <Row key={i} rec={rec} n={n} cursor={i === frame[2] ? frame[1] : -1} />)
          : null}
      </div>
    </div>
  )
}

const Row = memo(function Row({ rec, n, cursor }: { rec: Recording; n: number; cursor: number }) {
  const line = rec.lines[n]!
  const runs: React.ReactNode[] = []
  for (let i = 0; i < line.length; i += 2) {
    const s = rec.styles[line[i] as number]!
    runs.push(
      <span key={i} style={{ color: s.r ? '#0e0e13' : s.c, background: s.r ? (s.c ?? '#ececf1') : s.g, fontWeight: s.b ? 600 : undefined }}>
        {cells(line[i + 1] as string)}
      </span>,
    )
  }
  return (
    <div>
      {runs}
      {cursor >= 0 && <i style={{ left: `${cursor}ch` }} />}
    </div>
  )
})

/** The site's typeface has no rules, blocks or signs, and another one's are
    not as wide everywhere. So rules and blocks are drawn, and a sign stands in
    a cell of its own. */
const SIGNS = /(─+|[▀-█]|[←-⯿₹])/
function cells(text: string) {
  if (!SIGNS.test(text)) return text
  return text.split(SIGNS).map((t, i) => {
    if (i % 2 === 0) return t
    if (t[0] === '─') return <u key={i} style={{ width: `${t.length}ch` }} />
    const block = t.charCodeAt(0) - 0x2580
    if (block < 0 || block > 8) return <b key={i}>{t === '♥' ? '♥\uFE0E' : t}</b>
    // ▀ hangs from the top; ▁ to █ stand on the ground, an eighth more each.
    return <b key={i} style={{ background: `linear-gradient(currentColor 0 0) ${block ? 'bottom' : 'top'}/100% ${block ? block * 12.5 : 50}% no-repeat` }} />
  })
}
