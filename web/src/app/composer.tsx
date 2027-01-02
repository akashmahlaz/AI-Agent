// The message box: text that grows, attachments, and the row of chips with
// attach and send (stop while the agent works).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { githubQuery, taskBranch, type ConversationDetail } from '@/lib/queries'
import type { ReasoningLevel } from '@/lib/reasoning'
import { BranchChip, ConnectGitHub, EffortChip, FixedChip, REPO_RE, RepoChip } from './pickers'
import type { DesignRun } from '@/lib/design'
import { glideIn, leaveFrom } from './arrive'
import './design/composer.css'

/** Settings > Account > Send with Enter (kept as lc-send-enter). */
const sendsOnEnter = () => {
  try {
    return localStorage.getItem('lc-send-enter') !== '0'
  } catch {
    return true
  }
}

export interface Attachment {
  key: string
  name: string
  type: string
  url?: string
  error?: string
}

/** A queued item that goes to the designer with the next message. */
export interface QueueChip {
  id: string
  /** The comment's number on the canvas. */
  n?: number
  label: string
  where?: string
  onRemove: () => void
}

/** Design mode: the task is a canvas and every message goes to the designer. */
export interface DesignMode {
  /** The open design; null before the first one is drawn. */
  slug: string | null
  chips: QueueChip[]
  /** The part the person pointed at: the next message changes only it. */
  point?: { aid: string; selector: string; label: string; where: string } | null
  onUnpoint?: () => void
  /** What is typed, as it changes (the waiting frame takes its shape). */
  onText?: (text: string) => void
  /** A message went to the designer. */
  onSent?: (prompt: string) => void
  /** Screens are being picked to build: the build bar takes the box's place. */
  hidden?: boolean
}

export interface ComposerProps {
  busy: boolean
  placeholder: string
  /** Text to put in the box (an idea from the New task page). */
  seed?: { text: string; n: number }
  models: string[]
  model: string
  chosenModel: string
  onModel: (m: string) => void
  level: ReasoningLevel
  onLevel: (l: ReasoningLevel) => void
  /** The open task: its repository and branch are fixed. */
  conversation?: ConversationDetail
  /** For a new task: the repository it works on, then those beside it. */
  repos: string[]
  onRepos: (repos: string[]) => void
  base: string
  workBranch: string
  onBranch: (b: string, created: boolean) => void
  files: Attachment[]
  uploading: boolean
  onAttach: (files: FileList | File[]) => void
  onRemoveFile: (key: string) => void
  onSend: (prompt: string, design?: DesignRun) => void
  onStop: () => void
  /** While the agent works: a message it reads when its current step ends. */
  onSteer?: (text: string) => Promise<void>
  /** The task's designs, to refine one from the Design option. */
  designs?: { slug: string; title: string }[]
  /** Design mode is open: every message goes to the designer. */
  designing?: DesignMode
  /** In a task, the Design option opens Design mode instead. */
  onDesignMode?: () => void
  /** On the New task page: Design was turned on or off, and what's typed. */
  onDesignChange?: (on: boolean, text: string) => void
}

export function Composer(props: ComposerProps) {
  // A note left on the home page before signing up comes along once.
  const [text, setText] = useState(() => {
    try {
      const draft = sessionStorage.getItem('lovecode:draft') ?? ''
      if (draft) sessionStorage.removeItem('lovecode:draft')
      return draft
    } catch {
      return ''
    }
  })
  // The Design option: draw options on the canvas instead of changing code.
  const [design, setDesign] = useState({ on: false, options: 3, device: 'auto', target: '' })
  const ref = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLFormElement>(null)
  // The box glides here from the page the message was sent on.
  useLayoutEffect(() => glideIn(box.current), [])
  const c = props.conversation
  const { data: gh, isLoading: ghLoading } = useQuery({ ...githubQuery, enabled: !c })
  // New task opens with the box focused, as the design does.
  useEffect(() => {
    if (!c) ref.current?.focus()
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!props.seed) return
    setText(props.seed.text)
    props.designing?.onText?.(props.seed.text)
    ref.current?.focus()
    // Only when a new seed arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.seed])
  const dm = props.designing
  const chips = dm?.chips ?? []
  const submit = () => {
    const typed = text.trim()
    if (props.busy && props.onSteer && typed) {
      setText('')
      dm?.onText?.('')
      // Not sent: the words come back, unless something new was typed.
      props.onSteer(typed).catch(() => setText((t) => t || typed))
      return
    }
    // Queued comments can go alone: "Update the design from my comments".
    const prompt = typed || (dm && chips.length ? `Update the design from my ${chips.length} queued note${chips.length > 1 ? 's' : ''}.` : '')
    if (!prompt || props.busy || props.uploading) return
    if (!c) leaveFrom(box.current)
    const pt = dm?.point
    dm?.onSent?.(prompt)
    props.onSend(
      prompt,
      dm
        ? dm.slug
          ? pt
            ? { action: 'refine', slug: dm.slug, artboard: pt.aid, element: pt.selector, label: `${pt.label} on ${pt.where}` }
            : { action: 'refine', slug: dm.slug }
          : { action: 'explore', kind: 'flow', options: 1, device: 'auto' }
        : design.on
        ? design.target
          ? { action: 'refine', slug: design.target }
          : { action: 'explore', options: design.options, device: design.device }
        : undefined,
    )
    setText('')
    dm?.onText?.('')
  }
  // Grow with the content up to a cap.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 200) + 'px'
  }, [text])

  const chatBranch = c ? taskBranch(c) : null
  const designOn = !!dm || design.on
  return (
    <form
      ref={box}
      hidden={dm?.hidden}
      className={designOn ? 'composer designing' : 'composer'}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        props.onAttach(e.dataTransfer.files)
      }}
    >
      {dm?.point && (
        <div className="point" aria-live="polite">
          <i />
          <b>{dm.point.label}</b>
          <span>on {dm.point.where}</span>
          <button type="button" aria-label="Stop pointing at it" onClick={dm.onUnpoint}>
            <Ic.Close s={11} />
          </button>
        </div>
      )}
      {chips.length > 0 && (
        <ul className="queue" aria-label="Goes to the designer with your next message">
          {chips.map((q) => (
            <li key={q.id} className="qchip" title={q.where ? `${q.where}: ${q.label}` : q.label}>
              {q.n !== undefined && <i>{q.n}</i>}
              <b>{q.label}</b>
              {q.where && <span>{q.where}</span>}
              <button type="button" aria-label={`Remove "${q.label}"`} onClick={q.onRemove}>
                <Ic.Close s={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {props.files.length > 0 && (
        <ul className="att">
          {props.files.map((f) => (
            <li key={f.key} className={f.error ? 'bad' : undefined} title={f.error ?? f.name}>
              {f.url || f.error ? <Ic.Doc s={13} /> : <span className="spin" />}
              <span>{f.name}</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => props.onRemoveFile(f.key)}>
                <Ic.Close s={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={ref}
        rows={1}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          dm?.onText?.(e.target.value)
          if (design.on) props.onDesignChange?.(true, e.target.value)
        }}
        onPaste={(e) => {
          // Pasted screenshots and files attach; pasted text stays text.
          if (!e.clipboardData.files.length) return
          e.preventDefault()
          props.onAttach(e.clipboardData.files)
        }}
        onKeyDown={(e) => {
          // Enter sends, unless "Send with Enter" is off in Settings; then ⌘/Ctrl + Enter does.
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (sendsOnEnter() || e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            submit()
          }
        }}
        placeholder={props.busy && props.onSteer ? 'Add to this while it works' : dm ? (dm.point ? 'What should change here?' : props.placeholder) : design.on ? (design.target ? 'What should change in this design?' : 'Describe a screen, flow or page to design') : props.placeholder}
        aria-label="Message"
      />
      <div className="crow">
        {c ? (
          c.repo && (
            <>
              <FixedChip kind="repo" value={c.repo} repo={c.repo} also={c.alsoRepos} />
              {chatBranch && <FixedChip kind="branch" value={chatBranch} repo={c.repo} />}
            </>
          )
        ) : ghLoading ? null : gh?.connected ? (
          <>
            <RepoChip value={props.repos} onChange={props.onRepos} />
            {props.repos[0] && REPO_RE.test(props.repos[0]) && (
              <BranchChip key={props.repos[0]} repo={props.repos[0]} base={props.base} work={props.workBranch} onPick={props.onBranch} />
            )}
          </>
        ) : (
          <ConnectGitHub app={!!gh?.app} />
        )}
        <button
          type="button"
          className={designOn ? 'chip design on' : 'chip design'}
          aria-pressed={designOn}
          aria-label="Design"
          title={dm ? 'Design mode is open: messages go to the designer' : 'Design: draw screens on a canvas before any code'}
          onClick={() => {
            if (props.onDesignMode) return props.onDesignMode()
            props.onDesignChange?.(!design.on, text)
            setDesign((d) => ({ ...d, on: !d.on }))
            ref.current?.focus()
          }}
        >
          <Ic.Palette s={14} />
          <span className="dl">Design</span>
        </button>
        {!dm && design.on && !!props.designs?.length && (
          <label className="chip dsel" title="Draw new options, or change a design you have">
            <select value={design.target} onChange={(e) => setDesign((d) => ({ ...d, target: e.target.value }))} aria-label="Design to work on">
              <option value="">New options</option>
              {props.designs.map((d) => (
                <option key={d.slug} value={d.slug}>
                  Refine: {d.title || d.slug}
                </option>
              ))}
            </select>
          </label>
        )}
        {!dm && design.on && !design.target && (
          <>
            <label className="chip dsel" title="How many options to draw side by side">
              <select value={design.options} onChange={(e) => setDesign((d) => ({ ...d, options: Number(e.target.value) }))} aria-label="Options">
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'option' : 'options'}
                  </option>
                ))}
              </select>
            </label>
            <label className="chip dsel" title="Screen size">
              <select value={design.device} onChange={(e) => setDesign((d) => ({ ...d, device: e.target.value }))} aria-label="Device">
                <option value="auto">Any size</option>
                <option value="desktop">Desktop</option>
                <option value="tablet">Tablet</option>
                <option value="mobile">Mobile</option>
                <option value="poster">Poster</option>
              </select>
            </label>
          </>
        )}
        <span className="sp" />
        <EffortChip
          models={props.models}
          model={props.model}
          chosenModel={props.chosenModel}
          onModel={props.onModel}
          level={props.level}
          onLevel={props.onLevel}
        />
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) props.onAttach(e.target.files)
            e.target.value = ''
          }}
        />
        <button type="button" className="iconbtn" aria-label="Attach a file" onClick={() => picker.current?.click()}>
          <Ic.Attach />
        </button>
        {props.busy && !(props.onSteer && text.trim()) ? (
          <button type="button" className="send" onClick={props.onStop} aria-label="Stop">
            <Ic.Stop />
          </button>
        ) : (
          <button type="submit" className="send" disabled={(!text.trim() && !(dm && chips.length)) || props.uploading} aria-label="Send">
            <Ic.Send />
          </button>
        )}
      </div>
    </form>
  )
}
