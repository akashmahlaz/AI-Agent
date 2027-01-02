// GitHub: the real GitHub App connection, the repositories it can see and
// the permissions it asks for. Turning a repository off takes it away from
// the app through GitHub's API. Which ones an account gives is chosen on
// GitHub, so that opens the app's page there.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useWorkspaceId } from '@/app/org/workspace'
import { GitHubAccounts } from '@/app/github-accounts'
import { chooseRepos } from '@/lib/github'
import { githubQuery, githubReposQuery } from '@/lib/queries'
import { Repo } from '../icons'
import { GITHUB_PERMISSIONS } from '../settings.data'
import s from '../settings.module.css'
import { cx, Sec, useStore } from '../store'

interface GhSettings {
  branchPrefix: string
  draftPrs: boolean
  keepAgentsOnPrs: boolean
  deleteMergedBranches: boolean
}

export function GitHubSection() {
  const store = useStore()
  const { data: gh } = useQuery(githubQuery)
  const { data: repoData } = useQuery({ ...githubReposQuery, enabled: Boolean(gh?.connected) })
  const repos = repoData?.repos ?? []
  const account = (repo: string) => gh?.accounts?.find((a) => a.login.toLowerCase() === repo.split('/')[0]!.toLowerCase())
  const [gone, setGone] = useState<string[]>([])
  const removeRepo = async (full: string) => {
    setGone((g) => [...g, full])
    try {
      await api(`/integrations/github/repos/${full}`, { method: 'DELETE' })
      store.toast(`Agents lost access to ${full}`)
      void qc.invalidateQueries({ queryKey: githubReposQuery.queryKey })
    } catch (e) {
      setGone((g) => g.filter((x) => x !== full))
      const msg = e instanceof Error ? e.message : ''
      // An account linked before tokens were kept: GitHub's own page.
      if (/Connect GitHub again/.test(msg)) manage(full)
      else store.toast(msg || 'GitHub didn\u2019t take that change')
    }
  }
  const [prefix, setPrefix] = useState('lc/')
  // How agents use GitHub in this workspace (GET/PATCH /workspaces/{id}/github).
  const wsId = useWorkspaceId()
  const qc = useQueryClient()
  const gsKey = ['workspace', wsId, 'github-settings'] as const
  const { data: gs } = useQuery({ queryKey: gsKey, queryFn: () => api<GhSettings>(`/workspaces/${wsId}/github`), enabled: !!wsId })
  const [opts, setOpts] = useState<Omit<GhSettings, 'branchPrefix'>>({ draftPrs: false, keepAgentsOnPrs: true, deleteMergedBranches: true })
  useEffect(() => {
    if (!gs) return
    setPrefix(gs.branchPrefix)
    setOpts({ draftPrs: gs.draftPrs, keepAgentsOnPrs: gs.keepAgentsOnPrs, deleteMergedBranches: gs.deleteMergedBranches })
  }, [gs])
  const save = (patch: Partial<GhSettings>, done: string) => {
    if (!wsId) return store.toast(done)
    api<GhSettings>(`/workspaces/${wsId}/github`, { method: 'PATCH', body: JSON.stringify(patch) }).then(
      (r) => {
        qc.setQueryData(gsKey, r)
        store.toast(done)
      },
      (e: unknown) => {
        store.toast(e instanceof Error ? e.message : 'Couldn\u2019t save that. Try again.')
        if (gs) {
          setPrefix(gs.branchPrefix)
          setOpts({ draftPrs: gs.draftPrs, keepAgentsOnPrs: gs.keepAgentsOnPrs, deleteMergedBranches: gs.deleteMergedBranches })
        }
      },
    )
  }
  const flip = (k: keyof typeof opts, on: boolean, label: string) => {
    setOpts((o) => ({ ...o, [k]: on }))
    save({ [k]: on }, `${label} ${on ? 'on' : 'off'}`)
  }
  /** Every repository of its account is shared, so GitHub's page takes one away. */
  const manage = (repo: string) => {
    const url = account(repo)?.manageUrl ?? gh?.manageUrl
    if (!url) return store.toast('Connect GitHub first')
    chooseRepos(url)
    store.toast(`Take ${repo} away from the app on GitHub`)
  }

  return (
    <Sec
      id="github"
      desc="Agents reach your code through the GitHub App, never through personal tokens. They work on their own branches, and nothing reaches a repository until you open the pull request."
    >
      <div className={s.blk}>
        <h2>Accounts</h2>
        <GitHubAccounts c={{ card: s.card, row: s.row, rl: s.rl, rc: s.rc, btn: cx(s.btn, s.sm), red: s.red, foot: s.cfoot }} />
      </div>
      <div className={s.blk}>
        <h2>
          Repositories <small>{repos.length} that agents can work on</small>
        </h2>
        <div className={s.card}>
          {repos.length === 0 && <div className={s.empty}>{gh?.connected ? 'The app cannot see any repositories yet.' : 'Connect GitHub to choose repositories.'}</div>}
          {repos.map((r) => (
            <div key={r.full_name} className={s.repo}>
              <Repo style={{ color: 'var(--faint)' }} />
              <span className={s.nm}>
                {r.full_name}
                <small>
                  {r.private ? 'Private' : 'Public'} · default branch {r.default_branch}
                </small>
              </span>
              <input
                type="checkbox"
                className={s.sw}
                checked={!gone.includes(r.full_name)}
                aria-label={`Allow ${r.full_name}`}
                onChange={() => (account(r.full_name)?.selection === 'all' ? manage(r.full_name) : void removeRepo(r.full_name))}
              />
            </div>
          ))}
        </div>
      </div>
      <div className={s.blk}>
        <h2>Permissions the app asks for</h2>
        <div className={s.card}>
          {GITHUB_PERMISSIONS.map(([n, d, a]) => (
            <div key={n} className={s.perm}>
              <span>
                {n}
                <small>{d}</small>
              </span>
              <span className={cx(s.tag, a === 'Read and write' && s.ok)}>{a}</span>
            </div>
          ))}
        </div>
        <p className={s.note}>These are set by the app and shown here so you know exactly what it can do. Changing them requires a new approval on GitHub.</p>
      </div>
      <div className={s.blk}>
        <h2>Branches and pull requests</h2>
        <div className={s.card}>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Branch prefix</b>
              <small>
                A pull request gets a branch of its own. Example: <span className="mono">{(prefix.trim() || 'lc/') + 'upi-checkout'}</span>
              </small>
            </div>
            <div className={s.rc}>
              <input
                className={cx(s.inp, 'mono')}
                style={{ width: 120 }}
                aria-label="Branch prefix"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                onBlur={() => {
                  const v = prefix.trim()
                  if (gs && v === gs.branchPrefix) return
                  if (v) save({ branchPrefix: v }, `New tasks work on ${v} branches`)
                }}
              />
            </div>
          </div>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Open pull requests as drafts</b>
              <small>You can still mark one ready on the review page.</small>
            </div>
            <div className={s.rc}>
              <input type="checkbox" className={s.sw} aria-label="Open as drafts" checked={opts.draftPrs} onChange={(e) => flip('draftPrs', e.target.checked, 'Draft pull requests')} />
            </div>
          </div>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Keep working on open pull requests</b>
              <small>When CI fails or someone asks for changes on GitHub, lovecode pushes a fix to the same branch.</small>
            </div>
            <div className={s.rc}>
              <input type="checkbox" className={s.sw} aria-label="Keep working on open pull requests" checked={opts.keepAgentsOnPrs} onChange={(e) => flip('keepAgentsOnPrs', e.target.checked, 'Agents on open pull requests')} />
            </div>
          </div>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Delete the branch after merge</b>
            </div>
            <div className={s.rc}>
              <input type="checkbox" className={s.sw} aria-label="Delete branch after merge" checked={opts.deleteMergedBranches} onChange={(e) => flip('deleteMergedBranches', e.target.checked, 'Deleting merged branches')} />
            </div>
          </div>
        </div>
      </div>
    </Sec>
  )
}
