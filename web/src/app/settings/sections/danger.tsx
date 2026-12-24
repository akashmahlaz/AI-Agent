// Danger zone. Disconnect GitHub is real; pausing agents, the export,
// transferring ownership and deleting the workspace are built as designed
// and stay on this page.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '@/lib/api'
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
  const [deleted, setDeleted] = useState(false)
  const phrase = `delete ${store.workspace}`
  const disconnect = useMutation({
    mutationFn: () => api('/integrations/github/disconnect', { method: 'POST' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: githubQuery.queryKey })
      store.toast('GitHub disconnected')
    },
    onError: (e) => store.toast(e.message),
  })

  const pause = async () => {
    if (!store.paused) {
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
    store.setPaused(!store.paused)
    store.toast(store.paused ? 'Agents resumed' : 'All agents paused')
  }

  const doExport = async () => {
    if (exportState === 'ready') {
      const data = {
        workspace: store.workspace,
        exported: new Date().toISOString(),
        members: store.members.map(({ n, m, r }) => ({ name: n, email: m, role: r })),
        note: 'Sample export. Keys and secrets are never included.',
      }
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      a.download = 'workspace-export.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      return
    }
    setExportState('busy')
    await wait(1800)
    setExportState('ready')
    store.toast('Your export is ready')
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
    store.setMembers(store.members.map((u, i) => (u.n === to ? { ...u, r: 'Owner' } : i === 0 ? { ...u, r: 'Admin' } : u)))
    store.toast(`${to} now owns the workspace`)
    setTo('')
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
              {store.paused ? 'Resume agents' : 'Pause all agents'}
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
                .filter((u, i) => i > 0 && !u.pending)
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
            <small>Agents lose access to every repository right away. Open pull requests stay on GitHub.</small>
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
            <span>Deletion scheduled for January 7, 2027. Everyone has been told. Nothing is gone yet.</span>
            <span className={s.sp} />
            <button
              type="button"
              className={cx(s.btn, s.sm)}
              onClick={() => {
                setDeleted(false)
                setConfirm('')
              }}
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
              <button type="button" className={cx(s.btn, s.redfill)} disabled={confirm.trim().toLowerCase() !== phrase} onClick={() => setDeleted(true)}>
                Delete workspace
              </button>
            </div>
          </div>
        )}
      </div>
    </Sec>
  )
}
