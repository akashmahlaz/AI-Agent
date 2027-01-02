// Collapsed tool rows: an icon, what was done, how long it took and a short
// tail of the output; a click shows the whole output or the code written.
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Markdown } from '@/components/markdown'
import * as Ic from '@/components/icons'
import { patchFiles } from '@/lib/diff'
import { duration } from '@/lib/time'
import { connectGitHub } from '@/lib/github'
import { githubQuery } from '@/lib/queries'
import { useAsk } from './ask'
import { ConnectHost } from './hosts/connect-host'
import { hostsQuery, type HostId } from './hosts/data'
import { useWorkspaceId } from './org/workspace'
import { Step } from './cards'
import { Elapsed } from './elapsed'
import { argsOf, changesOf, exitOf, outputText, readPath, tailOf, type ToolBlock } from './reply'
import { agentOfKey } from './team'

interface AuthRequiredPayload {
  status: 'auth_required'
  provider: string
  label?: string
  pending_action?: string
  message?: string
}

function authRequiredOf(b: ToolBlock): AuthRequiredPayload | null {
  if (b.state === 'running' || !b.result || typeof b.result !== 'object') return null
  const r = b.result as Record<string, unknown>
  if (r.status !== 'auth_required' || typeof r.provider !== 'string') return null
  return {
    status: 'auth_required',
    provider: r.provider,
    label: typeof r.label === 'string' ? r.label : undefined,
    pending_action: typeof r.pending_action === 'string' ? r.pending_action : undefined,
    message: typeof r.message === 'string' ? r.message : undefined,
  }
}

// How long a tool took is known only while it streams; kept for the visit.
const toolMs = new Map<string, number>()

const EXT_LANG: Record<string, string> = {
  ts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', json: 'json', rs: 'rust', py: 'python',
  go: 'go', sql: 'sql', sh: 'shell', bash: 'shell', yml: 'yaml', yaml: 'yaml', toml: 'toml', css: 'css', html: 'html',
}

function fenced(lang: string, body: string) {
  const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map((m) => m.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${lang}\n${body.length > 20_000 ? body.slice(0, 20_000) + '\n… (cut for display)' : body}\n${fence}`
}

/** A file as highlighted code: an edit as its diff, a written or read file in its own language. */
function editAsCode(b: ToolBlock): string | null {
  const a = argsOf(b)
  const ext = typeof a.path === 'string' ? (a.path.split('.').pop() ?? '').toLowerCase() : ''
  const diff = changesOf(b)?.diff
  if (diff) return fenced('diff', diff)
  if (b.name === 'apply_patch' && typeof a.diff === 'string') return fenced('diff', a.diff)
  if (b.name === 'edit_file' && typeof a.old_text === 'string' && typeof a.new_text === 'string') {
    const mark = (text: string, sign: string) => text.split('\n').map((l) => sign + l)
    return fenced('diff', [...mark(a.old_text, '-'), ...mark(a.new_text, '+')].join('\n'))
  }
  if ((b.name === 'write_file' || b.name === 'create_file') && typeof a.contents === 'string') return fenced(EXT_LANG[ext] ?? '', a.contents)
  const read = b.name === 'read_file' && b.result && typeof b.result === 'object' ? (b.result as { contents?: unknown }).contents : null
  if (typeof read === 'string' && read) return fenced(EXT_LANG[ext] ?? '', read)
  return null
}

const EDITS = new Set(['edit_file', 'apply_patch', 'write_file'])

const FAILED: Record<string, string> = { Running: 'Could not run', Reading: 'Could not read', Writing: 'Could not write', Editing: 'Could not edit', Searching: 'Could not search', Listing: 'Could not list', Creating: 'Could not create' }

/** "Ran `npm test`" with the code part in bold, as the design writes it. */
function labelOf(b: ToolBlock): ReactNode {
  const a = argsOf(b)
  const run = b.state === 'running'
  const s = (x: unknown) => (typeof x === 'string' ? x : '')
  switch (b.name) {
    case 'hand_off': {
      const who = s(a.agent)
      const name = agentOfKey(who).name
      return (
        <>
          {run ? 'Handing' : 'Handed'} work to <b>{name || 'an agent'}</b>
        </>
      )
    }
    case 'report_checks':
      return (
        <>
          Ran <b>{s(a.command) || 'the checks'}</b>
        </>
      )
    case 'design_canvas': {
      const names = (Array.isArray(a.artboards) ? a.artboards : []).map((x) => s((x as { name?: unknown } | null)?.name)).filter(Boolean)
      if (run || !names.length) return run ? 'Drawing on the canvas' : 'Drew on the canvas'
      return (
        <>
          Drew <b>{names.join(', ')}</b>
        </>
      )
    }
    case 'github_create_repo':
      if (b.state !== 'error') break
      return 'Could not put the code on GitHub'
    case 'deploy_app': {
      if (b.state === 'error') return 'Could not publish the app'
      const url = s((b.result as { url?: unknown } | null)?.url)
      if (!url) break
      return (
        <>
          Published to <b>{url.replace(/^https:\/\//, '')}</b>
        </>
      )
    }
    case 'read_diff':
      return run ? 'Reading the change' : 'Read the change'
    case 'add_review_note':
      return (
        <>
          Left a note on <b>{s(a.path)}{typeof a.line === 'number' ? `:${a.line}` : ''}</b>
        </>
      )
    case 'submit_review':
      return a.verdict === 'approve' ? 'Approved the change' : 'Asked for changes'
  }
  if (EDITS.has(b.name) && b.state !== 'error') {
    const made = changesOf(b)?.files
    const files = made ?? (typeof a.diff === 'string' ? patchFiles(a.diff) : [])
    if (files.length) {
      const sum = (k: 'added' | 'removed') => files.reduce((n, f) => n + (f[k] ?? 0), 0)
      return (
        <>
          {run ? 'Editing' : b.name === 'write_file' ? 'Wrote' : 'Edited'} <b>{files[0]!.path}</b>
          {files.length > 1 && ` and ${files.length - 1} more`}
          {!run && (
            <>
              {' '}
              {sum('added') > 0 && <span className="add">+{sum('added')}</span>}
              {sum('removed') > 0 && <span className="del"> −{sum('removed')}</span>}
            </>
          )}
        </>
      )
    }
  }
  if (b.name === 'list_dir' && (!s(a.path) || a.path === '.')) return run ? 'Listing the folder' : 'Listed the folder'
  // A failed call never got its past tense from the server.
  const exit = exitOf(b)
  const label = b.state === 'error' ? (b.label || b.name).replace(/^(\w+ing)\b/, (w) => FAILED[w] ?? `Failed: ${w.toLowerCase()}`) : b.label || b.name
  return (
    <>
      {label.split(/`([^`]+)`/).map((p, i) => (i % 2 ? <b key={i}>{p}</b> : p))}
      {exit !== null && <span className="del"> exit {exit}</span>}
    </>
  )
}

/** A command's tail with its passes in green, as the design colours "✓" and "Tests 212 passed". */
function PassTail({ text }: { text: string }) {
  const parts = text.split(/(✓|✔|\bTests?\s+\d+\s+passed\b|\b\d+\s+passed\b)/)
  return <>{parts.map((p, i) => (i % 2 ? <span key={i} className="pass">{p}</span> : p))}</>
}

/** The picture of a page the agent looked at; only ones this server took. */
function pictureOf(b: ToolBlock): string | null {
  const p = (b.result as { picture?: unknown } | null | undefined)?.picture
  return typeof p === 'string' && /^\/local-uploads\/generated\/[\w-]+\/page\.jpg$/.test(p) ? p : null
}

function lookOf(b: ToolBlock): { title: string; wrong: number } {
  const r = b.result as Record<string, unknown>
  const n = (k: string) => (Array.isArray(r[k]) ? r[k].length : 0)
  return { title: typeof r.title === 'string' ? r.title : '', wrong: n('problems') + n('console') + n('failed') + (r.stopped ? 1 : 0) }
}

function Shot({ src, title, wrong }: { src: string; title: string; wrong: number }) {
  // Pictures are kept for a month.
  const [gone, setGone] = useState(false)
  if (gone) return null
  return (
    <a className="shot" href={src} target="_blank" rel="noreferrer">
      <img src={src} alt={`The page${title ? ` “${title}”` : ''} in the agent’s browser`} loading="lazy" onError={() => setGone(true)} />
      <span>
        {title || 'The page'}
        <small>{wrong ? `${wrong} ${wrong === 1 ? 'thing' : 'things'} to look at` : 'No problems found'}</small>
      </span>
    </a>
  )
}

function ToolIcon({ name }: { name: string }) {
  if (name === 'use_browser') return <Ic.Globe className="ic" />
  if (/write|patch|edit|create_file/.test(name)) return <Ic.Pencil className="ic" />
  if (/exec|run|shell|command|task|checks/.test(name)) return <Ic.Term className="ic" />
  if (/search|find|grep/.test(name)) return <Ic.SearchIc s={15} className="ic" />
  if (/list|dir|contents/.test(name)) return <Ic.Folder className="ic" />
  if (/read|file/.test(name)) return <Ic.Doc className="ic" />
  if (/web|http|fetch|url/.test(name)) return <Ic.Globe className="ic" />
  return <Ic.Wrench className="ic" />
}

const cut = (s: string, n = 8000) => (s.length > n ? s.slice(0, n) + '\n… (cut for display)' : s)

function Row(props: {
  open: boolean
  onToggle: () => void
  icon: ReactNode
  /** Working now: its words shimmer. */
  running?: boolean
  label: ReactNode
  dur: ReactNode
  tail?: ReactNode
  error?: string
  /** Always in view, under the row. */
  after?: ReactNode
  children?: ReactNode
}) {
  return (
    <Step icon={props.icon} live={props.running}>
      <div className={'tool' + (props.open ? ' open' : '')}>
      <button type="button" aria-expanded={props.open} onClick={props.onToggle}>
        <span className={props.running ? 'name shimmer' : 'name'}>{props.label}</span>
        {props.dur && <span className="dur">{props.dur}</span>}
        <Ic.ChevR className="chev" />
      </button>
      {!props.open && props.error && <div className="tail err">{props.error}</div>}
      {!props.open && props.tail && <div className="tail">{typeof props.tail === 'string' ? <PassTail text={props.tail} /> : props.tail}</div>}
      {props.after}
      {props.open && props.children}
      </div>
    </Step>
  )
}

export function ToolRow({ block, live }: { block: ToolBlock; live?: boolean }) {
  const [open, setOpen] = useState(false)
  const authReq = authRequiredOf(block)
  if (authReq) return <ConnectProviderRow block={block} auth={authReq} />
  if (live && block.ms !== undefined) toolMs.set(block.id, block.ms)
  const ms = live ? block.ms : (toolMs.get(block.id) ?? block.ms)
  const code = open ? editAsCode(block) : null
  const shot = block.name === 'use_browser' ? pictureOf(block) : null
  const full = open && !code ? outputText(block.result) || (block.args !== undefined ? JSON.stringify(block.args, null, 2) : '') : ''
  return (
    <Row
      open={open}
      onToggle={() => setOpen((o) => !o)}
      running={live && block.state === 'running'}
      icon={block.state === 'error' ? <Ic.Alert className="ic err" /> : <ToolIcon name={block.name} />}
      label={labelOf(block)}
      dur={live && block.state === 'running' ? <Elapsed since={block.start} /> : ms !== undefined && ms >= 1000 && duration(ms)}
      tail={block.state === 'error' ? '' : tailOf(block)}
      error={block.state === 'error' ? block.error : undefined}
      after={shot && <Shot src={shot} {...lookOf(block)} />}
    >
      {code ? (
        <div className="full code">
          <Markdown text={code} />
        </div>
      ) : (
        <div className="full">
          {cut(full)}
          {block.error && <span className="err">{(full ? '\n' : '') + block.error}</span>}
        </div>
      )}
    </Row>
  )
}

/** The agent needs an account it doesn't have: connected here, then it goes on. */
function ConnectProviderRow({ block, auth }: { block: ToolBlock; auth: AuthRequiredPayload }) {
  const ask = useAsk()
  const ws = useWorkspaceId() ?? ''
  const [open, setOpen] = useState(false)
  const isHost = auth.provider === 'vercel' || auth.provider === 'netlify' || auth.provider === 'aws'
  const label = auth.label || auth.provider.charAt(0).toUpperCase() + auth.provider.slice(1)
  const hosts = useQuery({ ...hostsQuery(ws), enabled: isHost && !!ws }).data
  const gh = useQuery({ ...githubQuery, enabled: auth.provider === 'github' }).data
  // Also true after coming back from the host's own page.
  const done = isHost ? !!hosts?.hosts.some((h) => h.id === auth.provider && h.connected) : !!gh?.connected
  const again = auth.pending_action ?? block.name
  return (
    <Step icon={isHost ? <Ic.Globe className="ic" /> : <Ic.GitHub />}>
      <div className="connect">
        <span>
          <b>{done ? `${label} is connected` : `Connect ${label} to go on`}</b>
          <small>{done ? 'For every project from now on.' : (auth.message ?? 'Once, for every project.')}</small>
        </span>
        {done ? (
          ask && (
            <button type="button" className="btn sm pri" onClick={() => ask(again === 'deploy_app' ? `${label} is connected. Publish it there now.` : `${label} is connected. Go on and put the code on GitHub.`)}>
              {again === 'deploy_app' ? `Publish to ${label}` : 'Go on'}
            </button>
          )
        ) : isHost && hosts && !hosts.canEdit ? (
          <small>A workspace admin connects it.</small>
        ) : (
          <button type="button" className="btn sm pri" onClick={() => (isHost ? setOpen(true) : void connectGitHub())}>
            Connect {label}
          </button>
        )}
      </div>
      {open && hosts && <ConnectHost host={auth.provider as HostId} hosts={hosts.hosts} onClose={() => setOpen(false)} onDone={() => setOpen(false)} />}
    </Step>
  )
}

/** The folder every path shares, if any: "src/checkout". */
function commonDir(paths: string[]): string {
  const dirs = paths.map((p) => p.split('/').slice(0, -1))
  const first = dirs[0] ?? []
  let n = first.length
  for (const d of dirs) {
    let i = 0
    while (i < n && d[i] === first[i]) i++
    n = i
  }
  return first.slice(0, n).join('/')
}

/** Several file reads in a row, as one "Read 23 files in src/checkout". */
export function ReadsRow({ blocks, live }: { blocks: ToolBlock[]; live?: boolean }) {
  const [open, setOpen] = useState(false)
  const paths = blocks.map(readPath).filter(Boolean)
  const running = blocks.find((b) => b.state === 'running')
  for (const b of blocks) if (live && b.ms !== undefined) toolMs.set(b.id, b.ms)
  // The reads run one after another: the row took as long as all of them.
  const times = blocks.map((b) => (live ? b.ms : (toolMs.get(b.id) ?? b.ms)))
  const ms = times.every((t) => t !== undefined) ? times.reduce<number>((s, t) => s + (t ?? 0), 0) : undefined
  const dir = commonDir(paths)
  const more = paths.length - 4
  const pair = (a: number) => paths.slice(a, a + 2).join(' · ')
  return (
    <Row
      open={open}
      onToggle={() => setOpen((o) => !o)}
      running={live && !!running}
      icon={<Ic.Doc className="ic" />}
      label={
        <>
          {running ? 'Reading' : 'Read'} <b>{blocks.length} files</b>
          {dir && ` in ${dir}`}
        </>
      }
      dur={live && running ? <Elapsed since={blocks[0]!.start} /> : ms !== undefined && ms >= 1000 && duration(ms)}
      tail={[pair(0), pair(2) + (more > 0 ? `  +${more} more` : '')].filter(Boolean).join('\n')}
    >
      <div className="full">{paths.join('\n')}</div>
    </Row>
  )
}
