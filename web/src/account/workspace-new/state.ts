import type { GroupId } from '@/app/org/data'
import {
  DEFAULT_RULES,
  GH_REPOS,
  GROUPS,
  SAMPLE,
  emails,
  validE,
  type GroupOpt,
  type Rules,
} from './workspace-new.data'

export type Gh = 'none' | 'wait' | 'ok' | 'pending' | 'later'
export type Pay = 'card' | 'invoice' | 'trial'
export type Period = 'm' | 'y'
export type SlugSt = 'idle' | 'checking' | 'short' | 'taken' | 'ok'
export type BuildSt = '' | 'on' | 'ok'
export type Phase = 'form' | 'creating' | 'ready'

/** One group's invitations: what is typed, and what was there when its warnings were last checked (on leaving the box). */
export interface GroupDraft {
  e: string
  shown: string
}

export interface WsState {
  step: number
  /** The furthest step reached: steps up to it can be revisited. */
  max: number
  name: string
  slug: string
  /** The address box as typed (it may end in a dash while you type). */
  slugText: string
  slugEdited: boolean
  slugSt: SlugSt
  dom: string
  groups: Record<string, GroupDraft>
  extra: GroupOpt[]
  gh: Gh
  repos: string[]
  period: Period
  pay: Pay
  email: string
  rules: Rules
  /** Which of the five parts of the picture are in place. */
  built: boolean[]
  phase: Phase
  build: BuildSt[]
}

export const PREVIEW = [
  ['start', 'Start'],
  ['filled', 'Filled'],
  ['loading', 'Creating'],
  ['error', 'GitHub error'],
  ['ready', 'Ready'],
] as const
export type PreviewState = (typeof PREVIEW)[number][0]

const EMPTY: WsState = {
  step: 0,
  max: 0,
  name: '',
  slug: '',
  slugText: '',
  slugEdited: false,
  slugSt: 'idle',
  dom: '',
  groups: {},
  extra: [],
  gh: 'none',
  repos: [],
  period: 'y',
  pay: 'card',
  email: '',
  rules: DEFAULT_RULES,
  built: [false, false, false, false, false],
  phase: 'form',
  build: ['', '', '', '', ''],
}

/** Everything answered, as in the design's filled preview. */
function filled(): WsState {
  const groups: Record<string, GroupDraft> = {}
  for (const id of ['payments', 'storefront', 'platform', 'mobile', 'data', 'security'] as GroupId[]) groups[id] = { e: SAMPLE[id], shown: SAMPLE[id] }
  return {
    ...EMPTY,
    name: 'Kirana Labs',
    slug: 'kirana-labs',
    slugText: 'kirana-labs',
    slugSt: 'ok',
    dom: 'kirana.example',
    groups,
    gh: 'ok',
    repos: GH_REPOS.slice(0, 6).map((r) => r[0]),
    email: 'finance@kirana.example',
  }
}

/** The page as each preview state opens it. */
export function initial(p: PreviewState): WsState {
  if (p === 'start') return EMPTY
  const f = filled()
  if (p === 'filled') return { ...f, built: [true, true, true, true, false], max: 4, step: 4 }
  if (p === 'loading') return { ...f, built: [true, true, true, true, true], max: 5, step: 5, phase: 'creating', build: ['ok', 'ok', 'on', '', ''] }
  if (p === 'error') return { ...f, built: [true, true, false, false, false], gh: 'none', repos: [], max: 2, step: 2 }
  return { ...f, built: [true, true, true, true, true], max: 5, step: 5, phase: 'ready', build: ['ok', 'ok', 'ok', 'ok', 'ok'] }
}

export const allGroups = (s: WsState) => GROUPS.concat(s.extra)
export const people = (s: WsState) => Object.values(s.groups).reduce((a, g) => a + emails(g.e).filter(validE).length, 0)
export const seatsOf = (s: WsState) => 1 + people(s)
export const groupCount = (s: WsState) => Object.keys(s.groups).length
