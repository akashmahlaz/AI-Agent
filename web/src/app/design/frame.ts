// How a design's screen is put in a frame: our CSP first (no scripts, no
// requests but fonts and images), a layout safety net, design-system tokens
// (low specificity so artboard overrides still win), then the design's tweak values.
import type { Tweak } from '@/lib/design'
import { tweakCss } from './export'

export const CSP =
  "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src data: blob: https:; media-src data: https:; form-action 'none'"

const BASE_CSS = '*,*::before,*::after{box-sizing:border-box}img,svg{max-width:100%;height:auto}'

function systemTokenCss(tokens?: Record<string, string> | null): string {
  if (!tokens) return ''
  const entries = Object.entries(tokens).filter(([k, v]) => /^--[a-zA-Z0-9_-]{1,64}$/.test(k) && typeof v === 'string' && v.trim())
  if (!entries.length) return ''
  const decls = entries
    .map(([k, v]) => `${k}:${v.replace(/<\/style/gi, '').replace(/[;{}]/g, '').trim()}`)
    .join(';')
  return `:where(:root){${decls}}`
}

export function prepare(html: string, tweaks: Tweak[], systemTokens?: Record<string, string> | null): string {
  const sysCss = systemTokenCss(systemTokens)
  const head =
    `<meta data-lc http-equiv="Content-Security-Policy" content="${CSP}">` +
    `<style data-lc-base>${BASE_CSS}</style>` +
    (sysCss ? `<style data-lc-sys>${sysCss}</style>` : '') +
    `<style data-lc>${tweakCss(tweaks)}</style>`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
}
