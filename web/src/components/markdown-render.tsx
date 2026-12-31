// Loaded on first use, in its own chunk with its CSS, so the login page and
// the app shell never pay for Markdown or syntax highlighting.
import { Markdown, type MarkdownComponents } from '@tanstack/markdown/react'
import { streamingMarkdownExtension } from '@tanstack/markdown/extensions/streaming'
import { createHighlighter } from '@tanstack/highlight/core'
import { createTanStackMarkdownHighlighter } from '@tanstack/highlight/markdown'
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
import '../highlight.css'

const highlighter = createHighlighter({
  languages: [plaintext, css, diff, go, html, js, json, jsx, python, rust, shell, sql, toml, ts, tsx, yaml],
})
const highlightMarkdownCode = createTanStackMarkdownHighlighter(highlighter)

// Model output is untrusted: raw HTML stays escaped (allowHtml is off) and
// executable URLs are dropped by the library. Outside links open in a new tab.
const components = {
  a(props) {
    const external = props.href?.startsWith('http') ?? false
    return <a {...props} rel={external ? 'nofollow noopener noreferrer' : props.rel} target={external ? '_blank' : props.target} />
  },
} satisfies MarkdownComponents

const streaming = [streamingMarkdownExtension()]

export function MarkdownBody({ text, live }: { text: string; live?: boolean }) {
  return (
    <Markdown
      components={components}
      highlighter={highlightMarkdownCode}
      extensions={live ? streaming : undefined}
      frontmatter={false}
      headingIds={false}
    >
      {text}
    </Markdown>
  )
}

/** A blog post: the same, with an address on every heading. */
export function ArticleBody({ text }: { text: string }) {
  return (
    <Markdown components={components} highlighter={highlightMarkdownCode} frontmatter={false} headingIds>
      {text}
    </Markdown>
  )
}
