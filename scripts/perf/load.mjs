// Load test against a locally started server (scripts/perf/serve.sh start).
// No paid service and no extra install: Node's own http client, spread over
// worker threads. Measures, and checks against budgets.json:
//   - idle memory (RSS) of the server
//   - thousands of open keep-alive connections, and the memory each costs
//   - thousands of long-lived SSE streams on one live agent run, and the
//     server memory each open stream costs
//   - thousands of viewers on one workspace's live channel (the board, the
//     inbox badge): memory per viewer, and how fast one event reaches all
//   - throughput and p50/p95/p99 latency of /healthz and real API routes
//   - a burst of thousands of concurrent connections, and memory after it
// Usage: SERVER_PID=<pid> node scripts/perf/load.mjs
// Settings: PERF_BASE (http://127.0.0.1:8099), LOAD_SECONDS (5 per route),
// LOAD_CONNECTIONS (64), BURST_CONNECTIONS (2000), IDLE_CONNECTIONS (2000),
// STREAMS (2000).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { availableParallelism } from 'node:os'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const BASE = process.env.PERF_BASE ?? 'http://127.0.0.1:8099'
const url = new URL(BASE)

// One worker: `conns` connections, each sending requests back to back
// until the deadline. Returns latencies (µs) and counts.
async function hammer({ path, headers, conns, ms, keepAlive }) {
  const agent = new http.Agent({ keepAlive, maxSockets: conns })
  const lat = []
  let ok = 0, errors = 0, bytes = 0
  const deadline = Date.now() + ms
  const one = () => new Promise((resolve) => {
    const t = process.hrtime.bigint()
    const req = http.request({ host: url.hostname, port: url.port, path, headers, agent }, (res) => {
      res.on('data', (c) => (bytes += c.length))
      res.on('end', () => {
        lat.push(Number(process.hrtime.bigint() - t) / 1000)
        res.statusCode < 400 ? ok++ : errors++
        resolve()
      })
    })
    req.on('error', () => { errors++; resolve() })
    req.end()
  })
  await Promise.all(Array.from({ length: conns }, async () => { while (Date.now() < deadline) await one() }))
  agent.destroy()
  return { lat, ok, errors, bytes }
}

if (!isMainThread) {
  hammer(workerData).then((r) => parentPort.postMessage(r))
} else {
  const { report, rss, sleep } = await import('./budget.mjs')
  const pid = Number(process.env.SERVER_PID)
  if (!pid) { console.error('SERVER_PID is required (scripts/perf/serve.sh prints it)'); process.exit(2) }
  const SECONDS = Number(process.env.LOAD_SECONDS ?? 5)
  const CONNS = Number(process.env.LOAD_CONNECTIONS ?? 64)
  const BURST = Number(process.env.BURST_CONNECTIONS ?? 2000)
  const STREAMS = Number(process.env.STREAMS ?? 2000)
  const WORKERS = Math.max(1, Math.min(4, availableParallelism() - 1))
  const mb = (b) => (b / 1048576).toFixed(1) + ' MB'

  const api = async (method, path, body, token) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 200)}`)
    return text ? JSON.parse(text) : null
  }

  const run = async (path, { token, conns = CONNS, seconds = SECONDS, keepAlive = true } = {}) => {
    const headers = token ? { authorization: `Bearer ${token}` } : {}
    const per = Math.ceil(conns / WORKERS)
    const parts = await Promise.all(Array.from({ length: WORKERS }, () => new Promise((resolve, reject) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { path, headers, conns: per, ms: seconds * 1000, keepAlive } })
      w.once('message', (m) => { resolve(m); w.terminate() })
      w.once('error', reject)
    })))
    const lat = parts.flatMap((p) => p.lat).sort((a, b) => a - b)
    const q = (f) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor(f * lat.length))] / 1000 : NaN)
    const ok = parts.reduce((s, p) => s + p.ok, 0)
    const errors = parts.reduce((s, p) => s + p.errors, 0)
    return { rps: ok / seconds, p50: q(0.5), p95: q(0.95), p99: q(0.99), errors, conns: per * WORKERS }
  }

  // Idle memory: after start-up, before any traffic.
  await sleep(3000)
  const idle = rss(pid)
  console.log(`server pid ${pid}, idle RSS ${mb(idle)}, ${WORKERS} load workers`)

  // A signed-in user with a connected (mock) provider and a few chats.
  const email = `perf-${Date.now()}@example.com`
  const auth = await api('POST', '/auth/signup', { email, password: 'perf-check-Password-1' })
  const token = auth.access_token
  console.log(`after sign-up RSS ${mb(rss(pid))}`)
  await api('POST', '/providers', { provider: 'deepseek', apiKey: 'mock-key' }, token)
  for (let i = 0; i < 20; i++) await api('POST', '/agent/conversations', { title: `Perf chat ${i}`, channel: 'coding' }, token)

  const measured = { idle_rss_bytes: idle }
  // Open connections: many clients that sent one request and stay connected
  // (keep-alive), as browsers do. Catches per-connection state in the server.
  const IDLE = Number(process.env.IDLE_CONNECTIONS ?? 2000)
  const idleAgent = new http.Agent({ keepAlive: true, maxSockets: IDLE, maxFreeSockets: IDLE })
  const beforeConns = rss(pid)
  let idleOk = 0
  await Promise.all(Array.from({ length: IDLE }, () => new Promise((resolve) => {
    const req = http.get({ host: url.hostname, port: url.port, path: '/healthz', agent: idleAgent }, (res) => {
      res.resume(); res.on('end', () => { if (res.statusCode === 200) idleOk++; resolve() })
    })
    req.on('error', resolve)
  })))
  await sleep(1000)
  const withConns = rss(pid)
  const perConn = (withConns - beforeConns) / Math.max(1, idleOk)
  console.log(`connections    ${idleOk} open; RSS ${mb(beforeConns)} -> ${mb(withConns)}, ${(perConn / 1024).toFixed(1)} KB per connection`)
  Object.assign(measured, { connections_open: idleOk, rss_per_connection_bytes: Math.max(0, perConn) })

  // Long-lived streams: one live run, thousands of viewers (every device and
  // teammate watching the same task gets its own SSE stream).
  const before = rss(pid)
  const runRes = await api('POST', '/agent/runs', { prompt: 'Reply slowly: stream 40s', model: 'deepseek/mock-coder', channel: 'coding' }, token)
  const agent = new http.Agent({ keepAlive: false, maxSockets: Infinity })
  let open = 0, firstEvent = 0, failed = 0
  const reqs = []
  const opened = Date.now()
  await new Promise((resolve) => {
    let settled = 0
    const timer = setTimeout(resolve, 20000)
    const done = () => { if (++settled === STREAMS) { clearTimeout(timer); resolve() } }
    for (let i = 0; i < STREAMS; i++) {
      const req = http.get({ host: url.hostname, port: url.port, path: `/agent/runs/${runRes.run_id}/sse`, agent, headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' } }, (res) => {
        if (res.statusCode !== 200) { failed++; res.resume(); return done() }
        open++
        let seen = false
        res.on('data', () => { if (!seen) { seen = true; firstEvent++; done() } })
        res.on('error', () => {})
      })
      req.on('error', () => { failed++; done() })
      reqs.push(req)
    }
  })
  const connectMs = Date.now() - opened
  await sleep(2000)
  const withStreams = rss(pid)
  const perStream = (withStreams - before) / Math.max(1, open)
  console.log(`streams        ${open} open, ${firstEvent} got events, ${failed} failed in ${connectMs} ms; RSS ${mb(before)} -> ${mb(withStreams)}, ${(perStream / 1024).toFixed(1)} KB per stream`)
  Object.assign(measured, {
    streams_open: open,
    streams_failed: failed + (STREAMS - firstEvent - failed),
    streams_connect_ms: connectMs,
    rss_with_streams_bytes: withStreams,
    rss_per_stream_bytes: Math.max(0, perStream),
  })
  for (const r of reqs) r.destroy()
  agent.destroy()
  idleAgent.destroy()
  await api('POST', `/agent/runs/${runRes.run_id}/cancel`, {}, token).catch(() => {})
  await sleep(1000)

  // The workspace's live channel: thousands of viewers on one workspace
  // (every open board, inbox and sidebar badge), then one event (a comment
  // on a task) that must reach every one of them.
  {
    const ws = (await api('GET', '/workspaces', null, token)).workspaces[0].id
    const task = (await api('GET', '/agent/conversations', null, token))[0]._id
    const wsAgent = new http.Agent({ keepAlive: false, maxSockets: Infinity })
    const beforeWs = rss(pid)
    let wsOpen = 0, wsHello = 0, wsFailed = 0, got = 0
    let sentAt = 0, lastAt = 0
    const wsReqs = []
    const wsOpened = Date.now()
    let allGot
    const reached = new Promise((r) => (allGot = r))
    await new Promise((resolve) => {
      let settled = 0
      const timer = setTimeout(resolve, 20000)
      const done = () => { if (++settled === STREAMS) { clearTimeout(timer); resolve() } }
      for (let i = 0; i < STREAMS; i++) {
        const req = http.get({ host: url.hostname, port: url.port, path: `/workspaces/${ws}/events`, agent: wsAgent, headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' } }, (res) => {
          if (res.statusCode !== 200) { wsFailed++; res.resume(); return done() }
          wsOpen++
          let hello = false, heard = false
          res.setEncoding('utf8')
          res.on('data', (c) => {
            if (!hello && c.includes('"hello"')) { hello = true; wsHello++; done() }
            if (!heard && sentAt && c.includes('comment.created')) {
              heard = true
              lastAt = Date.now()
              if (++got === wsOpen) allGot()
            }
          })
          res.on('error', () => {})
        })
        req.on('error', () => { wsFailed++; done() })
        wsReqs.push(req)
      }
    })
    const wsConnectMs = Date.now() - wsOpened
    await sleep(2000)
    const withWs = rss(pid)
    const perWs = (withWs - beforeWs) / Math.max(1, wsOpen)
    sentAt = Date.now()
    await api('POST', `/workspaces/${ws}/tasks/${task}/comments`, { body: 'Fan-out check' }, token)
    await Promise.race([reached, sleep(15000)])
    const fanout = got ? lastAt - sentAt : NaN
    console.log(`workspace live ${wsOpen} viewers, ${wsHello} said hello, ${wsFailed} failed in ${wsConnectMs} ms; RSS ${mb(beforeWs)} -> ${mb(withWs)}, ${(perWs / 1024).toFixed(1)} KB per viewer; one event reached ${got} in ${fanout} ms`)
    Object.assign(measured, {
      ws_viewers_open: wsOpen,
      ws_viewers_failed: wsFailed + (STREAMS - wsHello - wsFailed),
      rss_per_ws_viewer_bytes: Math.max(0, perWs),
      ws_event_reached: got,
      ws_fanout_ms: fanout,
    })
    for (const r of wsReqs) r.destroy()
    wsAgent.destroy()
    await sleep(1000)
  }

  const routes = [
    ['healthz', '/healthz', null],
    ['readyz', '/readyz', null],
    ['auth_me', '/auth/me', token],
    ['conversations', '/agent/conversations', token],
  ]
  for (const [name, path, tok] of routes) {
    const r = await run(path, { token: tok })
    console.log(`${name.padEnd(14)} ${String(Math.round(r.rps)).padStart(7)} req/s  p50 ${r.p50.toFixed(2)} ms  p95 ${r.p95.toFixed(2)} ms  p99 ${r.p99.toFixed(2)} ms  errors ${r.errors}  (${r.conns} connections)  RSS ${mb(rss(pid))}`)
    Object.assign(measured, { [`${name}_rps`]: r.rps, [`${name}_p50_ms`]: r.p50, [`${name}_p95_ms`]: r.p95, [`${name}_errors`]: r.errors })
  }

  // Burst: thousands of connections at once, signed-in route.
  const burst = await run('/auth/me', { token, conns: BURST, seconds: SECONDS })
  console.log(`burst          ${String(Math.round(burst.rps)).padStart(7)} req/s  p50 ${burst.p50.toFixed(2)} ms  p95 ${burst.p95.toFixed(2)} ms  errors ${burst.errors}  (${burst.conns} connections)  RSS ${mb(rss(pid))}`)
  Object.assign(measured, { burst_rps: burst.rps, burst_p95_ms: burst.p95, burst_errors: burst.errors, after_load_rss_bytes: rss(pid) })

  await sleep(3000)
  Object.assign(measured, { peak_rss_bytes: rss(pid, 'VmHWM'), settled_rss_bytes: rss(pid) })

  report('load', measured)
}
