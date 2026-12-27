// Design mode: the canvas's data, kept by the server in the task's
// workspace under .lovecode/designs (server/src/agent/design.rs).
import { api, post } from './api'

export interface Artboard {
  id: string
  name: string
  device: string
  width: number
  height: number
  notes?: string
}

export interface Tweak {
  id: string
  label: string
  kind: 'range' | 'color' | 'select' | string
  var: string
  min?: number
  max?: number
  step?: number
  unit?: string
  value: unknown
  options?: string[]
}

export interface DesignComment {
  id: string
  artboard: string
  selector: string
  target: string
  text: string
  author: string
  at: string
  state: 'open' | 'sent' | 'resolved' | string
  x: number
  y: number
  all: boolean
}

export interface Design {
  slug: string
  title: string
  brief: string
  createdAt: string
  updatedAt: string
  version: number
  versionAt: string
  versionBy: string
  picked: string | null
  artboards: Artboard[]
  tweaks: Tweak[]
  comments: DesignComment[]
}

export interface DesignSystem {
  scannedAt: string
  frameworks: string[]
  tokens: Record<string, string>
  darkTokens: Record<string, string>
  fonts: string[]
  tailwindConfig: string | null
  shadcn: unknown
  components: string[]
  cssFiles: string[]
}

export interface DesignFull {
  design: Design
  pages: Record<string, string>
  versions: { n: number; at: string; by: string; artboards: number }[]
}

/** What the composer's Design option sends with a run. */
export interface DesignRun {
  action: 'explore' | 'refine' | 'build'
  slug?: string
  options?: number
  device?: string
  artboard?: string
}

const base = (id: string) => `/agent/conversations/${id}`

export const designsQuery = (id: string, poll = false) => ({
  queryKey: ['designs', id] as const,
  queryFn: () => api<{ designs: Design[]; system: DesignSystem | null }>(`${base(id)}/designs`),
  refetchInterval: poll ? 3000 : (false as const),
})

export const designQuery = (id: string, slug: string) => ({
  queryKey: ['design', id, slug] as const,
  queryFn: () => api<DesignFull>(`${base(id)}/designs/${slug}`),
})

const send = <T>(path: string, method: string, body: unknown) => api<T>(path, { method, body: JSON.stringify(body) })

export const saveArtboard = (id: string, slug: string, aid: string, html: string) =>
  send<{ design: Design }>(`${base(id)}/designs/${slug}/artboards/${aid}`, 'PUT', { html })

export const patchDesign = (
  id: string,
  slug: string,
  body: Partial<{ title: string; artboards: Artboard[]; pages: Record<string, string>; tweaks: Tweak[]; comments: DesignComment[]; picked: string | null }>,
) => send<{ design: Design }>(`${base(id)}/designs/${slug}`, 'PATCH', body)

export const addComment = (
  id: string,
  slug: string,
  c: { artboard: string; selector: string; target: string; text: string; x: number; y: number; all: boolean },
) => post<{ design: Design }>(`${base(id)}/designs/${slug}/comments`, c)

export const restoreDesign = (id: string, slug: string, version: number) =>
  post<{ design: Design }>(`${base(id)}/designs/${slug}/restore`, { version })

export const rescanSystem = (id: string) => post<DesignSystem>(`${base(id)}/design-system`, {})

/** The colors among a scan's tokens, for swatches. */
export function colorTokens(tokens: Record<string, string>): [string, string][] {
  return Object.entries(tokens).filter(([, v]) => /^(#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|oklab\(|lab\(|lch\(|color\()/i.test(v.trim()))
}
