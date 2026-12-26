// Sizes of the built web app (web/dist/client), checked against budgets.json.
// Run after `npm run build` in web/:  node scripts/perf/web-size.mjs
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { ROOT, report } from './budget.mjs'

const dist = join(ROOT, 'web', 'dist', 'client')
if (!existsSync(join(dist, '_shell.html'))) {
  console.error('web/dist/client/_shell.html not found: run `npm run build` in web/ first')
  process.exit(2)
}
const gz = (p) => gzipSync(readFileSync(p), { level: 9 }).length
const shell = readFileSync(join(dist, '_shell.html'), 'utf8')

// The entry script and the stylesheets every page loads come from the shell.
const entry = /<script type="module"[^>]*src="\/([^"]+\.js)"/.exec(shell)?.[1]
const css = [...shell.matchAll(/<link rel="stylesheet" href="\/([^"]+\.css)"/g)].map((m) => m[1])
if (!entry) { console.error('no entry script in _shell.html'); process.exit(2) }

const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (!/\.(br|gz)$/.test(name)) files.push(p)
  }
}
walk(dist)

const entryPath = join(dist, entry)
const chunks = files.filter((p) => p.endsWith('.js') && p !== entryPath)
  .map((p) => ({ p, raw: statSync(p).size, gz: gz(p) }))
  .sort((a, b) => b.gz - a.gz)
const largest = chunks[0]
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0)
const js = files.filter((p) => p.endsWith('.js'))
const styles = files.filter((p) => p.endsWith('.css'))

const failed = report('web', {
  main_js_bytes: statSync(entryPath).size,
  main_js_gzip_bytes: gz(entryPath),
  main_css_bytes: sum(css, (c) => statSync(join(dist, c)).size),
  main_css_gzip_bytes: sum(css, (c) => gz(join(dist, c))),
  largest_chunk_bytes: largest.raw,
  largest_chunk_gzip_bytes: largest.gz,
  total_js_gzip_bytes: sum(js, gz),
  total_css_gzip_bytes: sum(styles, gz),
  total_client_bytes: sum(files, (p) => statSync(p).size),
  js_files: js.length,
})
console.log(`\nentry: ${entry}   stylesheets: ${css.join(', ')}   largest chunk: ${relative(dist, largest.p)}`)
console.log('five largest chunks (gzip):', chunks.slice(0, 5).map((c) => `${relative(dist, c.p)} ${(c.gz / 1024).toFixed(1)} KB`).join(', '))
if (failed) process.exitCode = 1
