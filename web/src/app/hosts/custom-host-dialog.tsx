import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Dialog } from '@/app/ui-kit/dialog'
import { KitLayer } from '@/app/ui-kit/layer'
import { hostsApi, type CustomHost } from './data'

const PROVIDERS = [
  ['custom', 'Custom / Any Host'],
  ['render', 'Render'],
  ['railway', 'Railway'],
  ['cloudflare', 'Cloudflare Pages'],
  ['coolify', 'Coolify'],
  ['dokploy', 'Dokploy'],
  ['fly', 'Fly.io'],
  ['digitalocean', 'DigitalOcean'],
  ['vps', 'Self-Hosted VPS'],
] as const

export default function CustomHostDialog({
  existing,
  projectId,
  onClose,
  onDone,
}: {
  existing?: CustomHost
  projectId?: string
  onClose: () => void
  onDone: (message: string) => void
}) {
  const qc = useQueryClient()
  const [name, setName] = useState(existing?.name ?? '')
  const [provider, setProvider] = useState(existing?.provider ?? 'custom')
  const [method, setMethod] = useState<'POST' | 'GET'>(existing?.method ?? 'POST')
  const [url, setUrl] = useState('')
  const [headerName, setHeaderName] = useState('')
  const [headerValue, setHeaderValue] = useState('')
  const [clearHeaders, setClearHeaders] = useState(false)
  const [liveUrl, setLiveUrl] = useState(existing?.liveUrl ?? '')
  const [sure, setSure] = useState(false)

  const refresh = () => {
    for (const key of ['hosts', 'publish', 'project']) void qc.invalidateQueries({ queryKey: [key] })
  }

  const save = useMutation({
    mutationFn: async (): Promise<{ name: string }> => {
      const headers =
        clearHeaders
          ? {}
          : headerName.trim() && headerValue.trim()
            ? { [headerName.trim()]: headerValue.trim() }
            : undefined
      const body = {
        name: name.trim(),
        provider,
        method,
        url: url.trim() || undefined,
        headers,
        liveUrl: liveUrl.trim(),
        projectId: existing ? existing.projectId : (projectId ?? null),
      }
      return existing ? hostsApi.updateCustom(existing.id, body) : hostsApi.createCustom(body)
    },
    onSuccess: (r) => {
      refresh()
      onDone(existing ? `${r.name} updated` : `${r.name} added as a custom host`)
    },
  })

  const remove = useMutation({
    mutationFn: () => hostsApi.deleteCustom(existing!.id),
    onSuccess: () => {
      refresh()
      onDone(`${existing!.name} removed`)
    },
  })

  const busy = save.isPending || remove.isPending
  const error = save.error ?? remove.error
  const ready = name.trim().length > 0 && (!!existing || url.trim().startsWith('https://'))

  return (
    <KitLayer>
      <Dialog
        open
        noValidate
        title={existing ? `Edit ${existing.name}` : 'Add custom host (BYOH)'}
        sub={
          existing
            ? 'Update host settings, rotate its webhook URL, or change its live URL.'
            : 'Connect Render, Railway, Cloudflare Pages, Coolify, Dokploy, or any server with a deploy webhook.'
        }
        onClose={onClose}
        onSubmit={(v) => {
          if (v === 'cancel') return
          if (v === 'save' && !busy && ready) save.mutate()
          if (v === 'drop' && !busy && existing) sure ? remove.mutate() : setSure(true)
          return false
        }}
        left={
          existing ? (
            <button className="btn red sm" value="drop" disabled={busy}>
              {sure ? 'Delete this host?' : 'Delete'}
            </button>
          ) : undefined
        }
        actions={
          <>
            <button className="btn" value="cancel">
              Cancel
            </button>
            <button className="btn pri" value="save" disabled={busy || !ready}>
              {save.isPending ? 'Saving…' : existing ? 'Save changes' : 'Add host'}
            </button>
          </>
        }
      >
        <div className="fld">
          <label htmlFor="ch-name">Host name</label>
          <input
            id="ch-name"
            className="inp"
            placeholder="e.g. Render Prod, Coolify VPS"
            maxLength={80}
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 10 }}>
          <div className="fld">
            <label htmlFor="ch-prov">Provider</label>
            <select id="ch-prov" className="sel" value={provider} onChange={(e) => setProvider(e.target.value)}>
              {PROVIDERS.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="fld">
            <label htmlFor="ch-method">Method</label>
            <select id="ch-method" className="sel" value={method} onChange={(e) => setMethod(e.target.value as 'POST' | 'GET')}>
              <option value="POST">POST</option>
              <option value="GET">GET</option>
            </select>
          </div>
        </div>

        <div className="fld">
          <label htmlFor="ch-url">{existing ? 'New deploy webhook URL (optional)' : 'Deploy webhook URL'}</label>
          <input
            id="ch-url"
            className="inp mono"
            type="password"
            autoComplete="new-password"
            placeholder={existing ? 'Leave blank to keep existing encrypted URL' : 'https://api.render.com/deploy/...'}
            value={url}
            onChange={(e) => setUrl(e.target.value.trim())}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="fld">
            <label htmlFor="ch-hname">Auth header name (optional)</label>
            <input
              id="ch-hname"
              className="inp mono"
              placeholder="Authorization"
              value={headerName}
              onChange={(e) => {
                setClearHeaders(false)
                setHeaderName(e.target.value)
              }}
            />
          </div>
          <div className="fld">
            <label htmlFor="ch-hval">Auth header value</label>
            <input
              id="ch-hval"
              className="inp mono"
              type="password"
              autoComplete="new-password"
              placeholder={existing?.hasHeaders ? 'Leave blank to keep saved header' : 'Bearer ...'}
              value={headerValue}
              onChange={(e) => {
                setClearHeaders(false)
                setHeaderValue(e.target.value)
              }}
            />
          </div>
        </div>

        {existing?.hasHeaders && !headerName && !headerValue && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--ink-2)' }}>
            <input type="checkbox" checked={clearHeaders} onChange={(e) => setClearHeaders(e.target.checked)} />
            Remove saved auth header
          </label>
        )}

        <div className="fld">
          <label htmlFor="ch-live">Live site URL (optional)</label>
          <input
            id="ch-live"
            className="inp mono"
            placeholder="https://myapp.com"
            value={liveUrl}
            onChange={(e) => setLiveUrl(e.target.value.trim())}
          />
        </div>

        <p className="muted" style={{ fontSize: 12.5 }}>
          The webhook URL and auth header are encrypted with workspace KMS. Neither team members nor the AI agent can read them back.
        </p>

        {error && (
          <span role="alert" style={{ color: 'var(--del)', fontSize: 13 }}>
            {error.message}
          </span>
        )}
      </Dialog>
    </KitLayer>
  )
}
