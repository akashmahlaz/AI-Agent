// Design mode: the canvas's data, kept by the server in the task's
// workspace under .lovecode/designs (server/src/agent/design.rs).
import type { QueryClient } from '@tanstack/react-query'
import { api, post } from './api'

export interface Artboard {
  id: string
  name: string
  device: string
  width: number
  height: number
  notes?: string
  /** The row it sits in on the canvas ("The flow", "Other options"). */
  group?: string
  /** Where its taps go in the prototype, drawn as arrows on the canvas. */
  links?: { to: string; label: string }[]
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
  handoff?: string[]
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
  /** Build: every artboard picked for the team. */
  artboards?: string[]
  /** Explore: screens and flow, one page, wireframe or redesign. */
  kind?: 'flow' | 'page' | 'wireframe' | 'redesign'
  /** Refine: the one element the person pointed at, and what they call it. */
  element?: string
  label?: string
}

/** An artboard the designer is writing right now, from data-design-draft. */
export interface DraftBoard {
  toolCallId: string
  slug: string
  title: string
  i: number
  id: string
  name: string
  device: string
  group: string
  width: number
  height: number
  html: string
}

/** Folds one data-design-draft event into the drafts, keyed by call and index. */
export function foldDraft(drafts: Record<string, DraftBoard>, d: Record<string, unknown>): Record<string, DraftBoard> {
  const call = String(d.toolCallId ?? '')
  const i = Number(d.i ?? 0)
  if (!call) return drafts
  const key = `${call}:${i}`
  const cur = drafts[key]
  const from = Number(d.from ?? 0)
  const append = String(d.append ?? '')
  const base = cur ? cur.html.slice(0, from) : ''
  return {
    ...drafts,
    [key]: {
      toolCallId: call,
      slug: String(d.slug ?? cur?.slug ?? ''),
      title: String(d.title ?? cur?.title ?? ''),
      i,
      id: String(d.id ?? cur?.id ?? `draft-${i}`),
      name: String(d.name ?? cur?.name ?? 'Drawing'),
      device: String(d.device ?? cur?.device ?? 'desktop'),
      group: String(d.group ?? cur?.group ?? ''),
      width: Number(d.width ?? cur?.width ?? 1280) || 1280,
      height: Number(d.height ?? cur?.height ?? 800) || 800,
      html: base + append,
    },
  }
}

const base = (id: string) => `/agent/conversations/${id}`

// Keep design queries fresh on mount and tab focus so reopening a task never
// shows a stale empty canvas after a background run finishes.
export const designsQuery = (id: string) => ({
  queryKey: ['designs', id] as const,
  queryFn: () => api<{ designs: Design[]; system: DesignSystem | null }>(`${base(id)}/designs`),
  staleTime: 0,
  refetchOnWindowFocus: true,
})

export const designQuery = (id: string, slug: string) => ({
  queryKey: ['design', id, slug] as const,
  queryFn: () => api<DesignFull>(`${base(id)}/designs/${slug}`),
  staleTime: 0,
  refetchOnWindowFocus: true,
})

const send = <T>(path: string, method: string, body: unknown) => api<T>(path, { method, body: JSON.stringify(body) })

export const saveArtboard = (id: string, slug: string, aid: string, html: string) =>
  send<{ design: Design }>(`${base(id)}/designs/${slug}/artboards/${aid}`, 'PUT', { html })

export const patchDesign = (
  id: string,
  slug: string,
  body: Partial<{ title: string; artboards: Artboard[]; pages: Record<string, string>; tweaks: Tweak[]; comments: DesignComment[]; picked: string | null; handoff: string[] }>,
) => send<{ design: Design }>(`${base(id)}/designs/${slug}`, 'PATCH', body)

export const addComment = (
  id: string,
  slug: string,
  c: { artboard: string; selector: string; target: string; text: string; x: number; y: number; all: boolean },
) => post<{ design: Design }>(`${base(id)}/designs/${slug}/comments`, c)

export const restoreDesign = (id: string, slug: string, version: number) =>
  post<{ design: Design }>(`${base(id)}/designs/${slug}/restore`, { version })

/** Puts a design the server returned into the shared cache, so the chat's
 * queued comments and the canvas agree. */
export function cacheDesign(qc: QueryClient, id: string, design: Design) {
  qc.setQueryData<DesignFull>(['design', id, design.slug], (old) => (old ? { ...old, design } : old))
  // The list says when each design last changed; behind, it would ask for this one again.
  qc.setQueryData<{ designs: Design[] }>(['designs', id], (old) => old && { ...old, designs: old.designs.map((d) => (d.slug === design.slug ? { ...d, ...design } : d)) })
}

export const rescanSystem = (id: string) => post<DesignSystem>(`${base(id)}/design-system`, {})

/** The colors among a scan's tokens, for swatches. */
export function colorTokens(tokens: Record<string, string>): [string, string][] {
  return Object.entries(tokens).filter(([, v]) => /^(#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|oklab\(|lab\(|lch\(|color\()/i.test(v.trim()))
}

/** The design's public link: null while it is off. */
export interface DesignLink {
  token: string | null
  /** Whether this person may turn it on and off. */
  mine: boolean
}

export const designLinkQuery = (id: string, slug: string) => ({
  queryKey: ['design-link', id, slug] as const,
  queryFn: () => api<DesignLink>(`${base(id)}/designs/${slug}/link`),
})
export const publishDesign = (id: string, slug: string) => send<DesignLink>(`${base(id)}/designs/${slug}/link`, 'PUT', {})
export const unpublishDesign = (id: string, slug: string) => api<DesignLink>(`${base(id)}/designs/${slug}/link`, { method: 'DELETE' })

/** What a public link shows. */
export interface PublicDesign {
  title: string
  updatedAt: string
  artboards: Artboard[]
  tweaks: Tweak[]
  pages: Record<string, string>
}

export const publicDesignQuery = (token: string) => ({
  queryKey: ['public-design', token] as const,
  queryFn: () => api<PublicDesign>(`/design-links/${encodeURIComponent(token)}`),
  retry: false,
  refetchOnWindowFocus: true,
})
