// Syntax colours for the room's file view, with TanStack Highlight's core
// API (createHighlighter + tokenize, per its reference docs) and the same
// languages and theme as the chat's code blocks. Tokens come back flat; they
// are cut into lines here so each line keeps its gutter and number.
import { createHighlighter } from '@tanstack/highlight/core'
import { css } from '@tanstack/highlight/languages/css'
import { diff } from '@tanstack/highlight/languages/diff'
import { go } from '@tanstack/highlight/languages/go'
import { html } from '@tanstack/highlight/languages/html'
import { js } from '@tanstack/highlight/languages/js'
import { json } from '@tanstack/highlight/languages/json'
import { jsx } from '@tanstack/highlight/languages/jsx'
import { plaintext } from '@tanstack/highlight/languages/plaintext'
import { python } from '@tanstack/highlight/languages/python'
import { rust } from '@tanstack/highlight/languages/rust'
import { shell } from '@tanstack/highlight/languages/shell'
import { sql } from '@tanstack/highlight/languages/sql'
import { toml } from '@tanstack/highlight/languages/toml'
import { ts } from '@tanstack/highlight/languages/ts'
import { tsx } from '@tanstack/highlight/languages/tsx'
import { yaml } from '@tanstack/highlight/languages/yaml'
import '../../highlight.css'

const highlighter = createHighlighter({
  languages: [plaintext, css, diff, go, html, js, json, jsx, python, rust, shell, sql, toml, ts, tsx, yaml],
})

const BY_EXT: Record<string, string> = {
  rs: 'rust', ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', py: 'python', go: 'go',
  css: 'css', html: 'html', htm: 'html', json: 'json', toml: 'toml', yaml: 'yaml', yml: 'yaml', sql: 'sql', sh: 'shell', bash: 'shell',
  zsh: 'shell', diff: 'diff', patch: 'diff',
}

export const langOf = (path: string) => BY_EXT[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'plaintext'

export interface Span {
  /** The token's class (th-keyword…), or none for plain text. */
  c?: string
  v: string
}

/** The code's lines, each as coloured spans. Very large text stays plain. */
export function colourLines(code: string, lang: string): Span[][] {
  const lines: Span[][] = [[]]
  if (code.length > 400_000) return code.split('\n').map((v) => [{ v }])
  const { tokens } = highlighter.tokenize(code, { lang })
  for (const t of tokens) {
    const parts = t.value.split('\n')
    parts.forEach((v, i) => {
      if (i > 0) lines.push([])
      if (v) lines[lines.length - 1]!.push({ c: t.className ? `th-${t.className}` : undefined, v })
    })
  }
  return lines
}
