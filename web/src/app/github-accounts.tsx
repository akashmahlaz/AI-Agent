// Every GitHub account connected, a person's or an organization's: what the
// app reaches in each, and one more. Settings and Integrations both show it,
// each in its own classes.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { post } from '@/lib/api'
import { addGitHub, chooseRepos, connectGitHub } from '@/lib/github'
import { githubQuery, githubReposQuery, type GithubAccount } from '@/lib/queries'

export interface Classes {
  card?: string
  row?: string
  rl?: string
  rc?: string
  btn?: string
  red?: string
  foot?: string
}

export function GitHubAccounts({ c }: { c: Classes }) {
  const qc = useQueryClient()
  const { data: gh } = useQuery(githubQuery)
  const [sure, setSure] = useState<number | 'all' | null>(null)
  const accounts = gh?.accounts ?? []
  const drop = useMutation({
    mutationFn: (id: number | 'all') => post(`/integrations/github/disconnect${id === 'all' ? '' : `?installation=${id}`}`, {}),
    onSettled: () => {
      setSure(null)
      for (const q of [githubQuery, githubReposQuery]) void qc.invalidateQueries({ queryKey: q.queryKey })
      void qc.invalidateQueries({ queryKey: ['integrations'] })
    },
  })
  const add = useMutation({ mutationFn: () => (accounts.length ? addGitHub() : connectGitHub()) })
  const error = drop.error ?? add.error
  const about = (a: GithubAccount) => a.problem ?? `${a.organization ? 'Organization' : 'Personal account'}, ${a.selection === 'all' ? 'all repositories' : 'only the repositories you chose'}`
  const button = (id: number | 'all', ask: string, yes: string) => (
    <button type="button" className={`${c.btn} ${c.red}`} disabled={drop.isPending} onClick={() => (sure === id ? drop.mutate(id) : setSure(id))}>
      {sure === id ? yes : ask}
    </button>
  )
  return (
    <div className={c.card}>
      {!accounts.length && (
        <div className={c.row}>
          <div className={c.rl}>
            <b>{gh?.connected ? 'Connected without the app' : 'No account connected'}</b>
            <small>{gh?.app === false ? 'The GitHub App isn’t set up on this server yet.' : 'Install the app on the repositories agents may work on.'}</small>
          </div>
        </div>
      )}
      {accounts.map((a) => (
        <div className={c.row} key={a.installationId}>
          {a.avatar ? <img src={a.avatar} alt="" width={30} height={30} style={{ borderRadius: a.organization ? 8 : '50%', flex: 'none' }} /> : <Ic.GitHub s={22} />}
          <div className={c.rl}>
            <b>@{a.login}</b>
            <small style={a.problem ? { color: 'var(--del)' } : undefined}>{about(a)}</small>
          </div>
          <div className={c.rc}>
            {a.manageUrl && !a.problem && (
              <button type="button" className={c.btn} onClick={() => chooseRepos(a.manageUrl!)}>
                Choose repositories
              </button>
            )}
            {button(a.installationId, 'Disconnect', 'Yes, disconnect')}
          </div>
        </div>
      ))}
      {(gh?.app !== false || accounts.length > 0) && (
        <div className={c.foot}>
          <small role={error ? 'alert' : undefined} style={error ? { color: 'var(--del)' } : undefined}>
            {error ? error.message : sure ? 'Agents lose its repositories at once. Nothing changes on GitHub.' : accounts.length ? 'Each task uses the account its repository is in.' : ''}
          </small>
          {accounts.length > 1 && button('all', 'Disconnect all', `Yes, all ${accounts.length}`)}
          {gh?.app !== false && (
            <button type="button" className={c.btn} disabled={add.isPending} onClick={() => add.mutate()}>
              {add.isPending ? 'Opening GitHub…' : accounts.length ? 'Add another account' : 'Connect GitHub'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
