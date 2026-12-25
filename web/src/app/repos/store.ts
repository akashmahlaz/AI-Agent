import { useSyncExternalStore } from 'react'
import type { GroupId } from '@/app/org/data'
import { CONNECTED, NOT_CONNECTED, freshRepo, type NotConnected, type RepoInfo, type Viewer } from './repos.data'

// The repositories the list and each repository's home share while you move
// between them: what is connected, access you asked for, and whose view the
// page shows. Sample state kept in memory; when the server has repositories,
// this becomes a query and its mutations.

interface State {
  repos: Record<string, RepoInfo>
  nc: NotConnected[]
  requested: Record<Viewer, Record<string, true>>
  viewer: Viewer
  /** The first visit shows the loading skeleton for a moment. */
  loaded: boolean
}

let state: State = {
  repos: structuredClone(CONNECTED),
  nc: structuredClone(NOT_CONNECTED),
  requested: { me: {}, ishaan: {} },
  viewer: 'me',
  loaded: false,
}
const subs = new Set<() => void>()
const set = (next: Partial<State>) => {
  state = { ...state, ...next }
  subs.forEach((f) => f())
}

export function useRepos() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => state,
  )
}

export const repoStore = {
  setViewer: (viewer: Viewer) => set({ viewer }),
  setLoaded: () => set({ loaded: true }),
  request: (n: string) => set({ requested: { ...state.requested, [state.viewer]: { ...state.requested[state.viewer], [n]: true } } }),
  unrequest: (n: string, viewer: Viewer) => {
    const mine = { ...state.requested[viewer] }
    delete mine[n]
    set({ requested: { ...state.requested, [viewer]: mine } })
  },
  /** Connects a repository; returns an undo. */
  connect: (name: string, groups: GroupId[]) => {
    const nc = state.nc.find((x) => x[0] === name)
    if (!nc) return () => {}
    set({ nc: state.nc.filter((x) => x !== nc), repos: { ...state.repos, [name]: freshRepo(nc, groups) } })
    return () => {
      const repos = { ...state.repos }
      delete repos[name]
      set({ repos, nc: [...state.nc, nc] })
    }
  },
  /** Disconnects a repository; returns an undo. */
  disconnect: (name: string) => {
    const keep = state.repos[name]
    if (!keep) return () => {}
    const repos = { ...state.repos }
    delete repos[name]
    const entry: NotConnected = [name, keep.d, keep.lang, false]
    set({ repos, nc: [entry, ...state.nc] })
    return () => set({ repos: { ...state.repos, [name]: keep }, nc: state.nc.filter((x) => x !== entry) })
  },
  /** Answers an access request on a repository's home. */
  answer: (name: string, who: string) => {
    const r = state.repos[name]
    if (r) set({ repos: { ...state.repos, [name]: { ...r, reqs: r.reqs.filter((x) => x[0] !== who) } } })
  },
}
