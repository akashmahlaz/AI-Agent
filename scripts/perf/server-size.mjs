// Size of the release server binary, checked against budgets.json.
//   node scripts/perf/server-size.mjs [path]   (default server/target/release/server)
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, report } from './budget.mjs'

const bin = process.argv[2] ?? process.env.SERVER_BIN ?? join(ROOT, 'server', 'target', 'release', 'server')
report('server', { binary_bytes: statSync(bin).size })
