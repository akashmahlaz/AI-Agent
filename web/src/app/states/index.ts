// The main window's error and empty states, each a component that draws the
// whole task view for that state (top bar, thread, state card, composer) and
// plays its own moment (retry, reconnect, approve…). Wrap them in StatesRoot
// for the design's colours. The gallery at /states shows them all.
import type { ComponentType } from 'react'
import { ConflictState } from './conflict'
import { CreditsState } from './credits'
import { FailedState } from './failed'
import { GithubState } from './github'
import { MaintState } from './maint'
import { NoReposState } from './no-repos'
import { NoTasksState } from './no-tasks'
import { OfflineState } from './offline'
import type { StateProps } from './parts'
import { PolicyState } from './policy'
import { ProviderState } from './provider'
import { RateState } from './rate'
import { SearchState } from './search'
import { ViewerState } from './viewer'

export { StatesRoot } from './root'
export type { StateProps } from './parts'
export {
  ConflictState, FailedState, GithubState, CreditsState, MaintState, NoReposState, NoTasksState, OfflineState, PolicyState, ProviderState, RateState,
  SearchState, ViewerState,
}

export type StateKind = 'err' | 'limit' | 'conn' | 'access' | 'empty'
export type StateId =
  | 'failed' | 'conflict' | 'credits' | 'provider' | 'rate' | 'github' | 'offline' | 'maint' | 'policy' | 'viewer' | 'notasks' | 'norepos' | 'search'

export interface StateEntry {
  id: StateId
  label: string
  Component: ComponentType<StateProps>
}

/** The states in the gallery's order, grouped by kind. */
export const STATE_GROUPS: [StateKind, StateEntry[]][] = [
  ['err', [
    { id: 'failed', label: 'Run failed', Component: FailedState },
    { id: 'conflict', label: 'Conflict', Component: ConflictState },
  ]],
  ['limit', [
    { id: 'credits', label: 'Out of credits', Component: CreditsState },
    { id: 'provider', label: 'Provider', Component: ProviderState },
    { id: 'rate', label: 'Rate limited', Component: RateState },
  ]],
  ['conn', [
    { id: 'github', label: 'GitHub', Component: GithubState },
    { id: 'offline', label: 'Offline', Component: OfflineState },
    { id: 'maint', label: 'Maintenance', Component: MaintState },
  ]],
  ['access', [
    { id: 'policy', label: 'Policy', Component: PolicyState },
    { id: 'viewer', label: 'Viewer', Component: ViewerState },
  ]],
  ['empty', [
    { id: 'notasks', label: 'No tasks', Component: NoTasksState },
    { id: 'norepos', label: 'No repos', Component: NoReposState },
    { id: 'search', label: 'No results', Component: SearchState },
  ]],
]
