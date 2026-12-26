import { useSyncExternalStore } from 'react'
import type { GroupId } from '@/app/org/data'
import { CONNECTED, NOT_CONNECTED, freshRepo, type NotConnected, type RepoInfo, type Viewer } from './repos.data'
import type { Extra } from './live'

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
  /** Set once the server answered: the lists below are the workspace's own. */
  live: null | {
    extra: Record<string, Extra>
    ncFull: Record<string, string>
    canConnect: boolean
    myGroups: string[]
    ghError: boolean
    manageUrl: string | null
  }
}

// Outside development the store starts empty and fills from the server.
let state: State = {
  repos: import.meta.env.DEV ? structuredClone(CONNECTED) : {},
  nc: import.meta.env.DEV ? structuredClone(NOT_CONNECTED) : [],
  requested: { me: {}, ishaan: {} },
  viewer: 'me',
  loaded: false,
  live: null,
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
  /** The server's lists replace the sample (homes already read stay until reread). */
  fromServer: (repos: Record<string, RepoInfo>, nc: NotConnected[], live: NonNullable<State['live']>) => {
    const prev = state.live?.extra ?? {}
    const keep: Record<string, RepoInfo> = {}
    for (const [n, r] of Object.entries(repos)) {
      const old = state.live && state.repos[n]
      keep[n] = old && prev[n]?.builds ? { ...old, groups: r.groups, sp: r.sp, last: r.last, lastWhat: r.lastWhat, env: r.env } : r
      // A home already read keeps what only the home knows (ids, builds, people, rules).
      if (prev[n]?.builds) live.extra[n] = { ...prev[n], full: live.extra[n]!.full, can: live.extra[n]!.can, asked: live.extra[n]!.asked }
    }
    set({ repos: keep, nc, live, loaded: true })
  },
  /** One repository's home from the server. */
  home: (n: string, info: RepoInfo, extra: Partial<Extra>) => {
    if (!state.live) return
    const e = { ...state.live.extra[n]!, ...extra }
    set({ repos: { ...state.repos, [n]: info }, live: { ...state.live, extra: { ...state.live.extra, [n]: e } } })
  },
  /** Marks a request sent (or withdrawn) on the server's copy. */
  asked: (n: string, on: boolean) => {
    if (!state.live?.extra[n]) return
    set({ live: { ...state.live, extra: { ...state.live.extra, [n]: { ...state.live.extra[n], asked: on } } } })
  },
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
