// The review screen's state: the files and their notes, viewed and
// collapsed files, the diff layout, the line being commented on, and the
// flows that answer a comment (simulated on the sample, real on a task).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { lineById, nameOf, numberHunks, patchLine, lineId, type DiffFile, type Line, type Msg, type Note } from './model'
import { sample } from './review.data'
import type { ReviewModel } from './source'
import { reducedMotion } from './toast'

export type DiffMode = 'unified' | 'split'

/** How a real task answers: a run in the task's conversation. */
export interface LiveAgent {
  ask: (prompt: string, signal: AbortSignal) => Promise<string>
  /** Refreshes the diff after the agent changed files. */
  refresh: () => void
  /** Saves a person's line note on the task; answers its id. */
  saveNote?: (n: { path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string }) => Promise<string>
  /** Marks a stored note open, resolved or fixed. */
  noteState?: (id: string, state: string) => Promise<void>
}

const hex = () => Math.random().toString(16).slice(2, 9)
let noteSeq = 0
const noteId = () => 'u' + noteSeq++

export function useReview(model: ReviewModel, toast: (t: string) => void, live?: LiveAgent) {
  const [files, setFiles] = useState(model.files)
  const [notes, setNotes] = useState(model.notes)
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set())
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  const [mode, setMode] = useState<DiffMode>('unified')
  const [composing, setComposing] = useState<string | null>(null)
  const [extraTests, setExtraTests] = useState(0)
  const [suites, setSuites] = useState(model.suites)
  const [freshCell, setFreshCell] = useState(false)
  const [attnFixed, setAttnFixed] = useState(false)
  const [descVersion, setDescVersion] = useState(0)

  // A real task's diff changes when the agent pushes; take the new files.
  useEffect(() => setFiles(model.files), [model.files])

  const alive = useRef(true)
  const abort = useRef<AbortController>(null!)
  useEffect(() => {
    alive.current = true
    const ctrl = (abort.current = new AbortController())
    return () => {
      alive.current = false
      ctrl.abort()
    }
  }, [])
  const wait = useCallback(
    (ms: number) => new Promise<boolean>((r) => setTimeout(() => r(alive.current), reducedMotion() ? 0 : ms)),
    [],
  )

  const editNote = useCallback((id: string, fn: (n: Note) => Note) => setNotes((ns) => ns.map((n) => (n.id === id ? fn(n) : n))), [])
  const setLastMsg = (n: Note, m: Msg): Note => ({ ...n, msgs: [...n.msgs.slice(0, -1), m] })
  const pushMsg = (n: Note, m: Msg): Note => ({ ...n, msgs: [...n.msgs, m] })
  const touch = useCallback((id: string, patch: Partial<Line>) => setFiles((fs) => patchLine(fs, id, patch)), [])

  const scrollToNote = (key: string) =>
    requestAnimationFrame(() => document.querySelector(`[data-note-key="${key}"]`)?.scrollIntoView({ block: 'center' }))

  // The sample's special moment: the agents rewrite a line in front of you.
  const fixing = useRef(false)
  const fixUpi = useCallback(
    async (fromUser?: string) => {
      const note = notes.find((n) => n.key === 'upi')
      if (!note || fixing.current) return
      fixing.current = true
      const id = note.id
      const line = note.lineId
      editNote(id, (n) => {
        let next: Note = { ...n, actions: undefined, state: 'working' }
        next = pushMsg(next, { who: 'A', text: fromUser ?? 'Yes, please require a letter or digit first.' })
        return pushMsg(next, { who: 'C', working: 'Reading src/checkout/upi.ts…' })
      })
      scrollToNote('upi')
      if (!(await wait(1300))) return
      editNote(id, (n) => setLastMsg(n, { who: 'C', working: 'Editing line 2…' }))
      touch(line, { gone: true })
      if (!(await wait(1100))) return
      touch(line, { gone: false, flash: true, touched: true })
      const target = sample.fixedPattern
      if (!reducedMotion()) {
        for (let k = 12; k <= target.length; k += 3) {
          touch(line, { c: target.slice(0, k) })
          await new Promise((r) => setTimeout(r, 22))
          if (!alive.current) return
        }
      }
      touch(line, { c: target })
      // The Tester pins it with a new test.
      const added = sample.newTest.map<Line>((c) => ({ id: lineId(), t: '+', c, o: null, n: null, touched: true, flash: true }))
      setFiles((fs) =>
        fs.map((f) => {
          if (!f.path.startsWith('tests/')) return f
          const [h, ...rest] = f.hunks
          if (!h) return f
          const end = h.lines.length - 1
          const lines = [...h.lines.slice(0, end), ...added, ...h.lines.slice(end)]
          return { ...f, add: f.add + added.length, hunks: numberHunks([{ ...h, lines }, ...rest]) }
        }),
      )
      setShut((s) => {
        const tests = files.find((f) => f.path.startsWith('tests/'))?.path
        if (!tests || !s.has(tests)) return s
        const next = new Set(s)
        next.delete(tests)
        return next
      })
      editNote(id, (n) =>
        pushMsg(setLastMsg(n, { who: 'C', text: `Done. A UPI ID must now start with a letter or digit. Pushed as commit \`${sample.fixCommit}\`.` }), {
          who: 'T',
          working: 'Adding a test and running the suite…',
        }),
      )
      if (!(await wait(1700))) return
      touch(line, { flash: false })
      for (const l of added) touch(l.id, { flash: false })
      setExtraTests(1)
      setSuites((ss) => ss && ss.map((x, i) => (i === 0 ? [x[0], x[1] + 1, '1.0s'] : x)))
      setFreshCell(true)
      editNote(id, (n) => ({
        ...pushMsg(setLastMsg(n, { who: 'T', text: `Added a test for \`.akash@bank\` in methods.test.ts. ${sample.tests + 1} tests pass.` }), {
          who: 'R',
          text: 'Re-read both changes. Resolved.',
        }),
        state: 'fixed',
      }))
      setAttnFixed(true)
      setDescVersion((v) => v + 1)
      toast(`Commit ${sample.fixCommit} pushed · ${sample.tests + 1} tests pass`)
    },
    [notes, files, editNote, touch, wait, toast],
  )

  const tests = model.tests === null ? null : model.tests + extraTests

  /** Sample: the Coder and Tester answer a change request after a pause. */
  const askSample = useCallback(
    async (lineIdOf: string, text: string) => {
      const hit = lineById(files, lineIdOf)
      if (!hit) return
      const id = noteId()
      setNotes((ns) => [...ns, { id, lineId: lineIdOf, state: 'working', msgs: [{ who: 'A', text }, { who: 'C', working: 'Reading the file…' }] }])
      if (!(await wait(1400))) return
      editNote(id, (n) => setLastMsg(n, { who: 'C', working: `Editing ${nameOf(hit.file.path)}…` }))
      if (!(await wait(1600))) return
      editNote(id, (n) => pushMsg(n, { who: 'T', working: 'Running the checkout tests…' }))
      if (!(await wait(1800))) return
      const c = hex()
      editNote(id, (n) => ({
        ...n,
        state: 'fixed',
        msgs: [
          n.msgs[0]!,
          { who: 'C', text: `Done. I pushed commit \`${c}\` to this branch with that change, and left the rest of the file as it was.` },
          { who: 'T', text: `Checks ran again on \`${c}\`: all ${tests ?? sample.tests} tests pass.` },
        ],
      }))
      touch(lineIdOf, { touched: true })
      toast(`New commit ${c} on ${model.branch}`)
    },
    [files, editNote, touch, wait, toast, tests, model.branch],
  )

  /** Real task: the request goes into the conversation and the agent's reply comes back here. */
  const askLive = useCallback(
    async (lineIdOf: string, text: string) => {
      if (!live) return
      const hit = lineById(files, lineIdOf)
      if (!hit) return
      const id = noteId()
      const where = hit.line.n ?? hit.line.o
      setNotes((ns) => [
        ...ns,
        { id, lineId: lineIdOf, state: 'working', msgs: [{ who: 'A', text }, { who: 'G', working: 'Sent to the agent. It is reading the file…' }] },
      ])
      toast('Sent to the agent in this task')
      const prompt = `Please change \`${hit.file.path}\`${where ? ` at line ${where}` : ''}:\n\n${text}\n\nPush the change to this task's branch and run the checks again.`
      try {
        const reply = await live.ask(prompt, abort.current.signal)
        if (!alive.current) return
        editNote(id, (n) => ({ ...setLastMsg(n, { who: 'G', text: reply.trim() ? clip(reply) : 'Done.' }), state: 'replied' }))
        touch(lineIdOf, { touched: true })
        live.refresh()
        toast('The agent replied')
      } catch (e) {
        if (!alive.current) return
        editNote(id, (n) => ({ ...setLastMsg(n, { who: 'G', text: `Could not reach the agent: ${e instanceof Error ? e.message : 'unknown error'}` }), state: 'open' }))
      }
    },
    [live, files, editNote, touch, toast],
  )

  const comment = useCallback(
    (lineIdOf: string, text: string) => {
      setComposing(null)
      const id = noteId()
      setNotes((ns) => [...ns, { id, lineId: lineIdOf, state: 'pending', msgs: [{ who: 'A', text }] }])
      // A real task keeps it on the server, so it is there next time too.
      const hit = live?.saveNote && !model.sample ? lineById(files, lineIdOf) : undefined
      if (hit && live?.saveNote) {
        const left = hit.line.t === '-'
        const line = (left ? hit.line.o : hit.line.n) ?? 1
        live.saveNote({ path: hit.file.path, line, side: left ? 'LEFT' : 'RIGHT', body: text }).then(
          (sid) => setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, id: sid } : n))),
          (e: unknown) => {
            setNotes((ns) => ns.filter((n) => n.id !== id))
            toast(e instanceof Error ? e.message : 'Couldn’t save the comment')
          },
        )
      }
      toast('Comment saved. It posts with the pull request.')
    },
    [toast, live, model.sample, files],
  )

  const ask = useCallback(
    (lineIdOf: string, text: string) => {
      setComposing(null)
      if (!model.sample) return void askLive(lineIdOf, text)
      const upi = notes.find((n) => n.key === 'upi')
      if (upi && upi.lineId === lineIdOf && !fixing.current) return void fixUpi(text)
      void askSample(lineIdOf, text)
    },
    [model.sample, askLive, askSample, fixUpi, notes],
  )

  const setNoteState = useCallback(
    (id: string, state: Note['state']) => {
      editNote(id, (n) => ({ ...n, state }))
      // Stored notes (not the ones made on this page a moment ago) keep their state.
      if (!model.sample && live?.noteState && !id.startsWith('u')) live.noteState(id, state === 'resolved' ? 'resolved' : 'open').catch(() => {})
    },
    [editNote, live, model.sample],
  )

  /** A real Reviewer note: the Coder is asked to fix it in this task, and the note is resolved. */
  const askFix = useCallback(
    (id: string) => {
      const n = notes.find((x) => x.id === id)
      if (!n) return
      if (model.sample) return void fixUpi()
      setNoteState(id, 'resolved')
      void askLive(n.lineId, `Please fix this review note: ${n.msgs[0]?.text ?? ''}`)
    },
    [notes, model.sample, fixUpi, setNoteState, askLive],
  )

  const toggleShut = useCallback((path: string) => setShut((s) => flip(s, path)), [])
  const setViewed = useCallback(
    (path: string, on: boolean) => {
      setSeen((s) => (on ? new Set(s).add(path) : without(s, path)))
      setShut((s) => (on ? new Set(s).add(path) : without(s, path)))
      if (on) {
        const i = files.findIndex((f) => f.path === path)
        const next = files.find((f, j) => j > i && !seen.has(f.path))
        if (next) requestAnimationFrame(() => document.querySelector(`[data-file="${CSS.escape(next.path)}"]`)?.scrollIntoView({ block: 'start' }))
      }
    },
    [files, seen],
  )
  const anyOpen = files.some((f) => !shut.has(f.path))
  const collapseAll = useCallback(() => setShut(anyOpen ? new Set(files.map((f) => f.path)) : new Set()), [anyOpen, files])
  const openFile = useCallback((path: string) => setShut((s) => without(s, path)), [])

  const counts = useMemo(() => {
    let open = 0
    let mine = 0
    for (const n of notes) {
      if (n.state === 'open') open++
      if (n.state === 'pending') mine++
    }
    return { open, mine }
  }, [notes])

  const add = files.reduce((n, f) => n + f.add, 0)
  const del = files.reduce((n, f) => n + f.del, 0)

  return {
    files,
    notes,
    seen,
    shut,
    mode,
    setMode,
    composing,
    setComposing,
    comment,
    ask,
    fixUpi,
    askFix,
    setNoteState,
    toggleShut,
    setViewed,
    collapseAll,
    anyOpen,
    openFile,
    counts,
    add,
    del,
    tests,
    suites,
    freshCell,
    attnFixed,
    descVersion,
  }
}

export type ReviewState = ReturnType<typeof useReview>

const flip = (s: ReadonlySet<string>, k: string) => (s.has(k) ? without(s, k) : new Set(s).add(k))
const without = (s: ReadonlySet<string>, k: string) => {
  const next = new Set(s)
  next.delete(k)
  return next
}
const clip = (t: string) => (t.length > 700 ? t.slice(0, 699).trimEnd() + '…' : t)

export type { DiffFile }
