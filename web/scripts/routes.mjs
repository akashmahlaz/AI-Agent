// Writes dist/client/routes.json: every path the app has a page for, read
// from the router's generated route tree. The Rust server answers 404 (with
// the app's own "not found" page) for paths that match none of them.
import { readFileSync, writeFileSync } from 'node:fs'

const tree = readFileSync(new URL('../src/routeTree.gen.ts', import.meta.url), 'utf8')
const block = tree.match(/fullPaths:\s*([\s\S]*?)\n\s*fileRoutesByTo/)
if (!block) throw new Error('routes.mjs: no fullPaths in routeTree.gen.ts; run vite dev once to regenerate it')
const paths = [...new Set([...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]))].sort()
if (!paths.includes('/')) throw new Error('routes.mjs: the route list has no home page')
writeFileSync(new URL('../dist/client/routes.json', import.meta.url), JSON.stringify(paths))
console.log(`routes.json: ${paths.length} routes`)
