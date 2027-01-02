#!/usr/bin/env node
// lovecode on this computer, always on the latest code: `node scripts/dev.mjs`.
//
// The page (http://localhost:3000) follows every change by itself. The server
// does not, so this builds it again after a change and swaps it once the build
// is good; a build that fails leaves the running one alone. `--server` leaves
// the page out.
import { spawn } from 'node:child_process'
import { existsSync, watch } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const server = join(root, 'server')
const web = join(root, 'web')
const onlyServer = process.argv.includes('--server')
const wanted = Number((process.env.LOVECODE_API_BIND ?? '127.0.0.1:8080').split(':').pop())

// The page is always the one on 3000: a built copy on 8080 would be an old one.
const env = { ...process.env, LOVECODE_WEB_DIR: '' }
const kit = join(homedir(), '.cache/lovecode-kit')
if (!env.LOVECODE_KIT_DIR && existsSync(kit)) env.LOVECODE_KIT_DIR = kit

const say = (text) => console.log(`\x1b[1;35mlovecode\x1b[0m ${text}`)
const taken = (port, host) =>
  new Promise((done) => {
    const s = connect(port, host)
    s.once('connect', () => (s.destroy(), done(true))).once('error', () => done(false))
  })

const busy = async (port) => (await taken(port, '127.0.0.1')) || (await taken(port, '::1'))

if (!onlyServer && (await busy(3000))) {
  say('port 3000 is in use. Stop what runs there (Ctrl-C in its terminal), then start this again.')
  process.exit(1)
}

let api = null
let page = null
let port = 0
let building = false
let again = false
let leaving = false

function build() {
  return new Promise((done) => {
    spawn('cargo', ['build', '--bin', 'server'], { cwd: server, env, stdio: 'inherit' }).once('exit', (code) => done(code === 0))
  })
}

function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode) return Promise.resolve()
  return new Promise((done) => {
    const force = setTimeout(() => child.kill('SIGKILL'), 8000)
    child.once('exit', () => (clearTimeout(force), done()))
    child.kill('SIGTERM')
  })
}

async function refresh() {
  if (building) return void (again = true)
  building = true
  do {
    again = false
    const t = Date.now()
    if (await build()) {
      if (again || leaving) continue
      await stop(api)
      // Another server may have taken the port: this one moves over, and the
      // page goes with it, so it never talks to somebody's older code.
      let free = wanted
      while (await busy(free)) free++
      if (free !== wanted) say(`port ${wanted} belongs to another server, so this one uses ${free}`)
      api = spawn(join(server, 'target/debug/server'), { cwd: server, env: { ...env, LOVECODE_API_BIND: `127.0.0.1:${free}` }, stdio: 'inherit' })
      if (!onlyServer && free !== port) {
        await stop(page)
        page = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'dev'], { cwd: web, env: { ...process.env, VITE_API_URL: `http://127.0.0.1:${free}` }, stdio: 'inherit' })
      }
      port = free
      const mine = api
      mine.once('exit', (code) => {
        if (mine === api && !leaving && code) say(`the server stopped (code ${code}). It starts again after the next change.`)
      })
      say(`server is on the latest code (${((Date.now() - t) / 1000).toFixed(0)} s)`)
    } else if (!leaving) say('that change does not build yet, so the server before it keeps running')
  } while (again && !leaving)
  building = false
}

let timer
const changed = () => {
  clearTimeout(timer)
  timer = setTimeout(refresh, 1000)
}
for (const dir of ['src', 'templates', 'migrations']) watch(join(server, dir), { recursive: true }, changed)
watch(server, (_, file) => (file === 'Cargo.toml' || file === 'Cargo.lock' || file === '.env') && changed())

async function leave() {
  if (leaving) return
  leaving = true
  await Promise.all([stop(api), stop(page)])
  process.exit(0)
}
process.on('SIGINT', leave).on('SIGTERM', leave).on('SIGHUP', leave)

await refresh()
if (!onlyServer) say('open http://localhost:3000')
