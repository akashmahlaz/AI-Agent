// A stand-in for an OpenAI-compatible model API, for load tests only.
// GET  /models            -> one model, so the provider can be connected.
// POST /chat/completions  -> a streamed text answer (no tool calls).
// The answer streams one word every MOCK_INTERVAL_MS (default 100) for
// MOCK_STREAM_MS (default 1000), so a run can be kept open on purpose.
// Usage: node scripts/perf/mock-llm.mjs [port]
import { createServer } from 'node:http'

const port = Number(process.argv[2] ?? 9931)
const interval = Number(process.env.MOCK_INTERVAL_MS ?? 100)

createServer((req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ data: [{ id: 'mock-coder' }] }))
  }
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    // A prompt that says "stream 30s" keeps the answer going for 30 s.
    const asked = /stream (\d+)s/.exec(body)
    const total = asked ? Number(asked[1]) * 1000 : Number(process.env.MOCK_STREAM_MS ?? 1000)
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    const base = { id: 'c1', object: 'chat.completion.chunk', model: 'mock-coder' }
    const send = (o) => res.write('data: ' + (typeof o === 'string' ? o : JSON.stringify(o)) + '\n\n')
    const started = Date.now()
    let n = 0
    const tick = setInterval(() => {
      if (res.destroyed) return clearInterval(tick)
      if (Date.now() - started < total) {
        send({ ...base, choices: [{ index: 0, delta: { content: `word${n++} ` } }] })
        return
      }
      clearInterval(tick)
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: n, total_tokens: 100 + n } })
      send('[DONE]')
      res.end()
    }, interval)
  })
}).listen(port, '127.0.0.1', () => console.log(`mock model on http://127.0.0.1:${port}`))
