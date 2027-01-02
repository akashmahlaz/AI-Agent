// Danger zone, all real: pause every agent (POST /workspaces/{id}/pause),
// export (the workspace, or your account in a personal workspace), hand
// ownership to an admin (confirmed by email), disconnect GitHub, and delete
// a team workspace with 14 days to undo.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, apiFetch, clearSession } from '@/lib/api'
import { errText, wsApi } from '@/app/org/api'
import { githubQuery } from '@/lib/queries'
import { Trash } from '../icons'
import s from '../settings.module.css'
import { cx, Sec, useStore, wait } from '../store'

export function Danger() {
  const store = useStore()
  const client = useQueryClient()
  const { data: gh } = useQuery(githubQuery)
  const [exportState, setExportState] = useState<'idle' | 'busy' | 'ready'>('idle')
  const [to, setTo] = useState('')
  const [confirm, setConfirm] = useState('')
  const dangerQ = useQuery({
    queryKey: ['ws-danger', store.wsId],
    queryFn: () => api<{ pausedAt: string | null; deleteOn: string | null }>(`/workspaces/${store.wsId}/danger`),
    enabled: !!store.wsId,
  })
  const paused = !!dangerQ.data?.pausedAt
  const deleteOn = dangerQ.data?.deleteOn ?? null
  const deleted = !!deleteOn
  const wsName = (store.current?.slug ?? store.current?.name ?? store.workspace).toLowerCase()
  const phrase = `delete ${wsName}`
  const exportUrl = store.team ? `/workspaces/${store.wsId}/export` : '/account/export'
  const [file, setFile] = useState<Blob | null>(null)
  const disconnect = useMutation({
    mutationFn: () => api('/integrations/github/disconnect', { method: 'POST' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: githubQuery.queryKey })
      store.toast('GitHub disconnected')
    },
    onError: (e) => store.toast(e.message),
  })

  const pause = async () => {
    if (!paused) {
      const r = await store.dialog({
        title: 'Pause every agent?',
        text: 'Running tasks will stop at their next safe step and keep their work. You can resume any time.',
        actions: [
          ['Cancel', 'cancel'],
          ['Pause all agents', 'ok', 'redfill'],
        ],
      })
      if (r !== 'ok') return
    }
    try {
      const r = await api<{ stopped?: number }>(`/workspaces/${store.wsId}/${paused ? 'resume' : 'pause'}`, { method: 'POST' })
      store.setPaused(!paused)
      store.toast(paused ? 'Agents resumed' : r.stopped ? `All agents paused · ${r.stopped} running task${r.stopped === 1 ? '' : 's'} stopped` : 'All agents paused')
    } catch (e) {
      store.toast(errText(e))
    }
    void dangerQ.refetch()
  }

  const doExport = async () => {
    if (exportState === 'ready' && file) {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(file)
      a.download = store.team ? 'workspace-export.json' : 'account-export.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      return
    }
    setExportState('busy')
    try {
      const [res] = await Promise.all([apiFetch(exportUrl), wait(600)])
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? 'Could not prepare the export')
      setFile(await res.blob())
      setExportState('ready')
      store.toast('Your export is ready')
    } catch (e) {
      setExportState('idle')
      store.toast(e instanceof Error ? e.message : 'Could not prepare the export')
    }
  }

  const transfer = async () => {
    const r = await store.dialog({
      title: `Make ${to} the owner?`,
      text: `${to} gets billing and this danger zone. You become an admin. Only the new owner can transfer it back.`,
      actions: [
        ['Cancel', 'cancel'],
        ['Transfer ownership', 'ok', 'redfill'],
      ],
    })
    if (r !== 'ok') return
    const who = store.members.find((u) => u.n === to)
    try {
      if (!who?.id) throw new Error('Choose a member')
      await wsApi.transfer(store.wsId, who.id)
      // The handover finishes when you confirm from the email we just sent.
      store.toast(`Check your email to confirm ${to} as the owner`)
      setTo('')
    } catch (e) {
      store.toast(errText(e))
    }
  }

  // In a personal workspace, deleting it closes the account: 30 days to restore from the email.
  const closeAccount = async () => {
    const me = await api<{ hasPassword?: boolean; email?: string }>('/auth/me').catch(() => null)
    const needsPassword = me?.hasPassword !== false
    let typed = ''
    const r = await store.dialog({
      title: 'Close your account?',
      text: 'You are signed out everywhere. Everything stays for 30 days and comes back from the link we email you; after that it is deleted for good.',
      body: (
        <input
          className={s.inp}
          type={needsPassword ? 'password' : 'email'}
          autoComplete={needsPassword ? 'current-password' : 'email'}
          placeholder={needsPassword ? 'Your password' : 'Your email address'}
          aria-label={needsPassword ? 'Your password' : 'Your email address'}
          onChange={(e) => (typed = e.target.value)}
        />
      ),
      actions: [
        ['Cancel', 'cancel'],
        ['Close account', 'ok', 'redfill'],
      ],
    })
    if (r !== 'ok') return
    try {
      await api('/account/delete', { method: 'POST', body: JSON.stringify(needsPassword ? { password: typed } : { email: typed }) })
      clearSession()
      location.assign('/')
    } catch (e) {
      store.toast(errText(e))
    }
  }

  const disconnectGitHub = async () => {
    const r = await store.dialog({
      title: 'Disconnect GitHub?',
      text: 'Agents lose access to every repository right away. Running tasks stop. Open pull requests stay on GitHub.',
      actions: [
        ['Cancel', 'cancel'],
        ['Disconnect', 'ok', 'redfill'],
      ],
    })
    if (r === 'ok') disconnect.mutate()
  }

  return (
    <Sec id="danger" desc="Each of these asks you to confirm. The ones that delete things give you 14 days to change your mind.">
      <div className={cx(s.card, s.dcard)}>
        <div className={s.row}>
          <div className={s.rl}>
            <b>Pause every agent</b>
            <small>Running tasks stop at their next safe step and keep their work. Nobody can start new tasks until you resume.</small>
          </div>
          <div className={s.rc}>
            <button type="button" className={s.btn} onClick={() => void pause()}>
              {paused ? 'Resume agents' : 'Pause all agents'}
            </button>
          </div>
        </div>
        <div className={s.row}>
          <div className={s.rl}>
            <b>Export workspace data</b>
            <small>Tasks, conversations, settings and usage as one JSON file. Keys and secrets are never included.</small>
          </div>
          <div className={s.rc}>
            <button type="button" className={s.btn} disabled={exportState === 'busy'} onClick={() => void doExport()}>
              {exportState === 'busy' ? (
                <>
                  <span className={s.spin} />
                  Preparing
                </>
              ) : exportState === 'ready' ? (
                'Download export'
              ) : (
                'Prepare export'
              )}
            </button>
          </div>
        </div>
        <div className={s.row}>
          <div className={s.rl}>
            <b>Transfer ownership</b>
            <small>The new owner gets billing and this zone. You become an admin.</small>
          </div>
          <div className={s.rc}>
            <select className={s.sel} style={{ width: 170 }} aria-label="New owner" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose a member</option>
              {store.members
                .filter((u, i) => i > 0 && !u.pending && u.r === 'Admin')
                .map((u) => (
                  <option key={u.m}>{u.n}</option>
                ))}
            </select>
            <button type="button" className={s.btn} disabled={!to} onClick={() => void transfer()}>
              Transfer
            </button>
          </div>
        </div>
        <div className={s.row}>
          <div className={s.rl}>
            <b>Disconnect GitHub</b>
            <small>Every connected account at once. Agents lose access to every repository right away; open pull requests stay on GitHub. One account alone is under GitHub.</small>
          </div>
          <div className={s.rc}>
            <button type="button" className={cx(s.btn, s.red)} disabled={!gh?.connected || disconnect.isPending} onClick={() => void disconnectGitHub()}>
              {gh?.connected ? 'Disconnect' : 'Disconnected'}
            </button>
          </div>
        </div>
        {deleted ? (
          <div className={s.deleted}>
            <Trash />
            <span>Deletion scheduled for {new Date(deleteOn!).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Everyone has been told. Nothing is gone yet.</span>
            <span className={s.sp} />
            <button
              type="button"
              className={cx(s.btn, s.sm)}
              onClick={() =>
                void api(`/workspaces/${store.wsId}/restore`, { method: 'POST' })
                  .then(() => store.toast('Deletion cancelled'), (e: unknown) => store.toast(errText(e)))
                  .finally(() => {
                    setConfirm('')
                    void dangerQ.refetch()
                  })
              }
            >
              Undo
            </button>
          </div>
        ) : (
          <div className={s.row} style={{ flexWrap: 'wrap' }}>
            <div className={s.rl}>
              <b>Delete this workspace</b>
              <small>
                Deletes tasks, workspaces, keys and members after 14 days. Your repositories on GitHub are not touched. Type{' '}
                <span className="mono" style={{ color: 'var(--ink)' }}>
                  {phrase}
                </span>{' '}
                to confirm.
              </small>
            </div>
            <div className={s.rc}>
              <input className={cx(s.inp, 'mono')} placeholder={phrase} style={{ width: 170 }} aria-label={`Type ${phrase} to confirm`} autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              <button type="button" className={cx(s.btn, s.redfill)} disabled={confirm.trim().toLowerCase() !== phrase}
                onClick={() =>
                  !store.team
                    ? void closeAccount()
                    : void api(`/workspaces/${store.wsId}/delete`, { method: 'POST', body: JSON.stringify({ confirm: confirm.trim() }) })
                    .then(() => store.toast('Deletion scheduled'), (e: unknown) => store.toast(errText(e)))
                    .finally(() => void dangerQ.refetch())
                }
              >
                Delete workspace
              </button>
            </div>
          </div>
        )}
      </div>
    </Sec>
  )
}
