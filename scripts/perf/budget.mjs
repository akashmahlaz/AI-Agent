// Shared by every perf script: reads budgets.json, prints one table per
// section and marks the process failed when a number is over its budget.
// A result can also be written to PERF_OUT (a JSON file) so CI can keep it.
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const budgets = JSON.parse(readFileSync(join(ROOT, 'budgets.json'), 'utf8'))

const fmt = (v, unit) => {
  if (v == null || Number.isNaN(v)) return 'n/a'
  if (unit === 'bytes') return v >= 1048576 ? (v / 1048576).toFixed(2) + ' MB' : (v / 1024).toFixed(1) + ' KB'
  if (unit === 'ms') return v.toFixed(v < 10 ? 2 : 0) + ' ms'
  if (unit === 'req/s') return Math.round(v) + ' req/s'
  return String(v)
}

/**
 * section: key in budgets.json ("web", "server", "load", "pages").
 * measured: { name: number }. Each budget entry is { max, unit } or { min, unit }.
 * A measured name with no budget is shown as "info".
 */
export function report(section, measured) {
  const want = budgets[section] ?? {}
  const rows = []
  let failed = 0
  for (const [name, value] of Object.entries(measured)) {
    const b = want[name]
    let status = 'info', limit = ''
    if (b && value != null) {
      if (b.max != null) { limit = '≤ ' + fmt(b.max, b.unit); status = value <= b.max ? 'ok' : 'OVER' }
      if (b.min != null) { limit = '≥ ' + fmt(b.min, b.unit); status = value >= b.min ? 'ok' : 'UNDER' }
      if (status !== 'ok') failed++
    } else if (b) { status = 'MISSING'; failed++; limit = b.max != null ? '≤ ' + fmt(b.max, b.unit) : '≥ ' + fmt(b.min, b.unit) }
    rows.push([name, fmt(value, b?.unit ?? guessUnit(name)), limit, status])
  }
  for (const name of Object.keys(want)) if (!(name in measured) && !name.startsWith('_')) {
    rows.push([name, 'not measured', '', 'MISSING']); failed++
  }
  const w = [0, 1, 2, 3].map((i) => Math.max(...rows.map((r) => r[i].length), ['budget', 'measured', 'limit', 'status'][i].length))
  const line = (r) => r.map((c, i) => c.padEnd(w[i])).join('  ')
  console.log(`\n== ${section}`)
  console.log(line(['budget', 'measured', 'limit', 'status']))
  console.log(w.map((n) => '-'.repeat(n)).join('  '))
  for (const r of rows) console.log(line(r))
  if (failed) {
    console.log(`\n${failed} ${section} budget(s) failed. If the growth is on purpose, raise the number in budgets.json in the same change (see docs/performance.md).`)
    process.exitCode = 1
  }
  // GitHub Actions: put the same table in the run summary.
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [`### ${section}`, '', '| budget | measured | limit | status |', '|---|---|---|---|',
      ...rows.map((r) => `| ${r.join(' | ')} |`), ''].join('\n')
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n')
  }
  if (process.env.PERF_OUT) {
    const prev = existsSync(process.env.PERF_OUT) ? JSON.parse(readFileSync(process.env.PERF_OUT, 'utf8')) : {}
    prev[section] = { ...(prev[section] ?? {}), ...measured }
    writeFileSync(process.env.PERF_OUT, JSON.stringify(prev, null, 2))
  }
  return failed
}

function guessUnit(name) {
  if (/_ms$/.test(name)) return 'ms'
  if (/bytes|_kb|size|rss/.test(name)) return 'bytes'
  if (/rps/.test(name)) return 'req/s'
  return ''
}

/** Resident memory of a process, in bytes, from /proc (Linux). */
export function rss(pid, key = 'VmRSS') {
  const line = readFileSync(`/proc/${pid}/status`, 'utf8').split('\n').find((l) => l.startsWith(key + ':'))
  return line ? Number(line.split(/\s+/)[1]) * 1024 : null
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
