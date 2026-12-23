// Writes .br and .gz next to every text asset in dist/client so the Rust
// server (tower-http ServeDir precompressed_*) can send them without
// compressing on each request.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

const root = new URL('../dist/client/', import.meta.url).pathname
const textual = /\.(js|css|html|svg|json|txt|map)$/

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path)
    else if (textual.test(name)) {
      const data = readFileSync(path)
      writeFileSync(path + '.br', brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }))
      writeFileSync(path + '.gz', gzipSync(data, { level: 9 }))
    }
  }
}
walk(root)
