// First page load of / and /chat in headless Chrome, against a locally
// started server (scripts/perf/serve.sh start), checked against budgets.json.
// Each page loads in a fresh browser profile (empty cache) over an emulated
// "Fast 4G" network, so the timings follow the bytes and the request chain.
//
// Needs puppeteer-core, which is not a project dependency. Install it in any
// folder and point PERF_DEPS there (default: the current directory):
//   npm i --prefix /tmp/perf-deps puppeteer-core@26
//   PERF_DEPS=/tmp/perf-deps CHROME_PATH=/usr/bin/google-chrome node scripts/perf/pages.mjs
// Without CHROME_PATH it tries @sparticuz/chromium from PERF_DEPS.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { report } from './budget.mjs'

const BASE = process.env.PERF_BASE ?? 'http://127.0.0.1:8099'
const deps = createRequire(join(process.env.PERF_DEPS ?? process.cwd(), 'package.json'))
const load = async (name) => import(pathToFileURL(deps.resolve(name)).href)
const { default: puppeteer, PredefinedNetworkConditions } = await load('puppeteer-core')

let executablePath = process.env.CHROME_PATH
let args = ['--no-sandbox']
if (!executablePath) {
  const { default: chromium } = await load('@sparticuz/chromium')
  executablePath = await chromium.executablePath()
  args = chromium.args
}

// A signed-in user for /chat, made through the API.
const res = await fetch(BASE + '/auth/signup', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: `pages-${Date.now()}@example.com`, password: 'perf-check-Password-1' }),
})
if (!res.ok) throw new Error(`signup: ${res.status} ${await res.text()}`)
const auth = await res.json()

const browser = await puppeteer.launch({ executablePath, args, headless: true })

async function measure(path, { signedIn = false } = {}) {
  const ctx = await browser.createBrowserContext()
  const page = await ctx.newPage()
  await page.setViewport({ width: 1280, height: 800 })
  await page.emulateNetworkConditions(PredefinedNetworkConditions['Fast 4G'])
  if (signedIn) {
    await page.evaluateOnNewDocument((a) => {
      localStorage.setItem('lovecode_access_token', a.access_token)
      localStorage.setItem('lovecode_access_token_expires_at', String(a.expires_at))
      localStorage.setItem('lovecode_user', JSON.stringify(a.user))
    }, auth)
  }
  // Largest contentful paint is only reported to an observer.
  await page.evaluateOnNewDocument(() => {
    globalThis.__lcp = 0
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) globalThis.__lcp = e.startTime
    }).observe({ type: 'largest-contentful-paint', buffered: true })
  })
  const cdp = await page.createCDPSession()
  await cdp.send('Network.enable')
  let bytes = 0, requests = 0
  const urls = {}, list = []
  cdp.on('Network.requestWillBeSent', (e) => { urls[e.requestId] = e.request.url.replace(BASE, '') })
  cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; requests++; list.push([urls[e.requestId], e.encodedDataLength]) })
  // /chat keeps one stream open for live changes, so it is never fully idle.
  await page.goto(BASE + path, { waitUntil: 'networkidle2', timeout: 60000 })
  await new Promise((r) => setTimeout(r, 500))
  const t = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]
    return { fcp: fcp?.startTime ?? null, lcp: globalThis.__lcp || null, dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, path: location.pathname }
  })
  const m = await page.metrics()
  await ctx.close()
  // PERF_VERBOSE=1 lists every file the page downloaded, largest first.
  if (process.env.PERF_VERBOSE) console.log(path, list.sort((a, b) => b[1] - a[1]).map(([u, b]) => `${u} ${(b / 1024).toFixed(1)} KB`).join('\n  '))
  if (t.path !== path) throw new Error(`${path} ended on ${t.path}: the page did not load as expected`)
  return { transfer_bytes: bytes, requests, fcp_ms: t.fcp, lcp_ms: t.lcp, dcl_ms: t.dcl, load_ms: t.load, js_heap_bytes: m.JSHeapUsedSize, script_ms: m.ScriptDuration * 1000, dom_nodes: m.Nodes }
}

const measured = {}
for (const [name, path, opts] of [['home', '/', {}], ['chat', '/chat', { signedIn: true }]]) {
  // Best of three, so one slow start-up of the browser does not fail the check.
  const runs = []
  for (let i = 0; i < 3; i++) runs.push(await measure(path, opts))
  const best = Object.fromEntries(Object.keys(runs[0]).map((k) => [k, Math.min(...runs.map((r) => r[k] ?? Infinity))]))
  for (const [k, v] of Object.entries(best)) measured[`${name}_${k}`] = Number.isFinite(v) ? v : null
}
await browser.close()
report('pages', measured)
