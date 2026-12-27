// How a design's screen is put in a frame: our CSP first (no scripts, no
// requests but fonts and images), then the design's tweak values.
import type { Tweak } from '@/lib/design'
import { tweakCss } from './export'

export const CSP =
  "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src data: blob: https:; media-src data: https:; form-action 'none'"

export function prepare(html: string, tweaks: Tweak[]): string {
  const head = `<meta data-lc http-equiv="Content-Security-Policy" content="${CSP}"><style data-lc>${tweakCss(tweaks)}</style>`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
}
