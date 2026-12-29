/** The names and values of a pasted .env, the last one of a name winning. */
export function parseEnv(text: string): { name: string; value: string }[] {
  const out = new Map<string, string>()
  // A quoted value may run over several lines, like a private key.
  const line = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(?:"((?:\\[\s\S]|[^"\\])*)"|'([^']*)'|([^\r\n]*))/gm
  for (const m of text.matchAll(line)) {
    const value = m[2] !== undefined ? m[2].replace(/\\([\s\S])/g, (_, c: string) => (c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c)) : (m[3] ?? m[4]!.replace(/(^|[ \t])#.*$/, '').trim())
    if (value) out.set(m[1]!.toUpperCase(), value)
  }
  return [...out].map(([name, value]) => ({ name, value }))
}
