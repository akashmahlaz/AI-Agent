// Collapsed tool rows: an icon, what was done, how long it took and a short
// tail of the output; a click shows the whole output or the code written.
import { useState, type ReactNode } from 'react'
import { Markdown } from '@/components/markdown'
import * as Ic from '@/components/icons'
import { patchFiles } from '@/lib/diff'
import { duration } from '@/lib/time'
import { Elapsed } from './elapsed'
import { argsOf, outputText, readPath, tailOf, type ToolBlock } from './reply'
import { agentOfKey } from './team'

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

/** A file edit as highlighted code: a patch as a diff, a written file in its own language. */
function editAsCode(b: ToolBlock): string | null {
  const a = argsOf(b)
  if (b.name === 'apply_patch' && typeof a.diff === 'string') return fenced('diff', a.diff)
  if ((b.name === 'write_file' || b.name === 'create_file') && typeof a.contents === 'string') {
    const ext = typeof a.path === 'string' ? (a.path.split('.').pop() ?? '').toLowerCase() : ''
    return fenced(EXT_LANG[ext] ?? '', a.contents)
  }
  return null
}

/** "Ran `npm test`" with the code part in bold, as the design writes it. */
function labelOf(b: ToolBlock): ReactNode {
  const a = argsOf(b)
  const run = b.state === 'running'
  const s = (x: unknown) => (typeof x === 'string' ? x : '')
  switch (b.name) {
    case 'hand_off': {
      const who = s(a.agent)
      const name = agentOfKey(who).name !== who ? agentOfKey(who).name : who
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
  if (b.name === 'apply_patch') {
    const files = typeof a.diff === 'string' ? patchFiles(a.diff) : []
    if (files.length)
      return (
        <>
          {b.state === 'running' ? 'Editing' : 'Edited'} <b>{files[0]!.path}</b>
          {files.length > 1 && ` and ${files.length - 1} more`}
        </>
      )
  }
  return (b.label || b.name).split(/`([^`]+)`/).map((p, i) => (i % 2 ? <b key={i}>{p}</b> : p))
}

/** A command's tail with its passes in green, as the design colours "✓" and "Tests 212 passed". */
function PassTail({ text }: { text: string }) {
  const parts = text.split(/(✓|✔|\bTests?\s+\d+\s+passed\b|\b\d+\s+passed\b)/)
  return <>{parts.map((p, i) => (i % 2 ? <span key={i} className="pass">{p}</span> : p))}</>
}

function ToolIcon({ name }: { name: string }) {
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
  label: ReactNode
  dur: ReactNode
  tail?: ReactNode
  error?: string
  children?: ReactNode
}) {
  return (
    <div className={'tool' + (props.open ? ' open' : '')}>
      <button type="button" aria-expanded={props.open} onClick={props.onToggle}>
        {props.icon}
        <span className="name">{props.label}</span>
        {props.dur && <span className="dur">{props.dur}</span>}
        <Ic.ChevR className="chev" />
      </button>
      {!props.open && props.error && <div className="tail err">{props.error}</div>}
      {!props.open && props.tail && <div className="tail">{typeof props.tail === 'string' ? <PassTail text={props.tail} /> : props.tail}</div>}
      {props.open && props.children}
    </div>
  )
}

const spinner = <span className="spin" role="img" aria-label="Running" />

export function ToolRow({ block, live }: { block: ToolBlock; live?: boolean }) {
  const [open, setOpen] = useState(false)
  if (live && block.ms !== undefined) toolMs.set(block.id, block.ms)
  const ms = live ? block.ms : toolMs.get(block.id)
  const code = open ? editAsCode(block) : null
  const full = open && !code ? outputText(block.result) || (block.args !== undefined ? JSON.stringify(block.args, null, 2) : '') : ''
  return (
    <Row
      open={open}
      onToggle={() => setOpen((o) => !o)}
      icon={block.state === 'running' ? spinner : block.state === 'error' ? <Ic.Alert className="ic err" /> : <ToolIcon name={block.name} />}
      label={labelOf(block)}
      dur={live && block.state === 'running' ? <Elapsed since={block.start} /> : ms !== undefined && duration(ms)}
      tail={block.state === 'error' ? '' : tailOf(block)}
      error={block.state === 'error' ? block.error : undefined}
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
  const times = blocks.map((b) => (live ? b.ms : toolMs.get(b.id)))
  const ms = times.every((t) => t !== undefined) ? times.reduce<number>((s, t) => s + (t ?? 0), 0) : undefined
  const dir = commonDir(paths)
  const more = paths.length - 4
  const pair = (a: number) => paths.slice(a, a + 2).join(' · ')
  return (
    <Row
      open={open}
      onToggle={() => setOpen((o) => !o)}
      icon={running ? spinner : <Ic.Doc className="ic" />}
      label={
        <>
          {running ? 'Reading' : 'Read'} <b>{blocks.length} files</b>
          {dir && ` in ${dir}`}
        </>
      }
      dur={live && running ? <Elapsed since={blocks[0]!.start} /> : ms !== undefined && duration(ms)}
      tail={[pair(0), pair(2) + (more > 0 ? `  +${more} more` : '')].filter(Boolean).join('\n')}
    >
      <div className="full">{paths.join('\n')}</div>
    </Row>
  )
}
