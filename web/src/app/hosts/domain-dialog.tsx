import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Dialog } from '@/app/ui-kit/dialog'
import { KitLayer } from '@/app/ui-kit/layer'
import { domainsQuery, hostsApi, type Domain, type Domains } from './data'

// A project's own domain: write it, set the records shown where it was
// bought, and it goes live by itself once they are seen. For a site on our
// hosting the free address can be changed here too.

export default function DomainDialog({ project, onClose }: { project: string; onClose: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ ...domainsQuery(project), refetchInterval: (s) => (s.state.data?.domains.some((d) => d.state === 'waiting') ? 10_000 : false) })
  const d = q.data
  const [name, setName] = useState('')
  const [address, setAddress] = useState<string | null>(null)
  const put = (v: Domains) => {
    qc.setQueryData(domainsQuery(project).queryKey, v)
    for (const key of ['publish', 'project', 'projects', 'project-deploys']) void qc.invalidateQueries({ queryKey: [key] })
  }
  const add = useMutation({
    mutationFn: () => hostsApi.addDomain(project, name),
    onSuccess: (v) => {
      put(v)
      setName('')
    },
  })
  const drop = useMutation({ mutationFn: (n: string) => hostsApi.removeDomain(project, n), onSuccess: put })
  const move = useMutation({
    mutationFn: () => hostsApi.setAddress(project, address ?? ''),
    onSuccess: (v) => {
      put(v)
      setAddress(null)
    },
  })
  const busy = add.isPending || drop.isPending || move.isPending
  const error = add.error ?? drop.error ?? move.error ?? q.error
  const moving = address !== null && address !== d?.ours?.address
  return (
    <KitLayer>
      <Dialog
        open
        noValidate
        wide
        title="Domain"
        sub={d?.host ? `Where people open this site. It is on ${d.host}.` : 'Where people open this site.'}
        onClose={onClose}
        onSubmit={(v) => {
          if (v === 'cancel') return
          if (!busy) moving ? move.mutate() : name && add.mutate()
          return false
        }}
        actions={
          <>
            <button className="btn" value="cancel">
              Done
            </button>
            {(moving || (d?.canEdit && !d.whyNot)) && (
              <button className="btn pri" value="save" disabled={busy || !(moving ? address : name)}>
                {moving ? 'Change the address' : add.isPending ? 'Connecting…' : 'Connect'}
              </button>
            )}
          </>
        }
      >
        {!d ? (
          !q.isError && <span className="spin" />
        ) : (
          <>
            {d.ours?.online && d.host === 'lovecode' && (
              <div className="fld">
                <label htmlFor="daddr">Free address</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input id="daddr" className="inp mono" style={{ flex: 1, minWidth: 0 }} autoComplete="off" spellCheck={false} disabled={!d.canEdit} value={address ?? d.ours.address} maxLength={50} onChange={(e) => setAddress(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
                  <span className="muted mono">.{d.ours.domain}</span>
                </div>
                {moving && <span className="hint">The old address stops working.</span>}
              </div>
            )}
            {d.domains.map((x) => (
              <One key={x.name} d={x} canEdit={d.canEdit} busy={busy} onRemove={() => drop.mutate(x.name)} onVerify={() => void q.refetch()} />
            ))}
            {d.whyNot ? (
              <p className="muted">{d.whyNot}</p>
            ) : (
              d.canEdit && (
                <div className="fld">
                  <label htmlFor="dname">{d.domains.length ? 'Another domain' : 'Your own domain'}</label>
                  <input id="dname" className="inp" value={name} placeholder="chai.com" autoComplete="off" spellCheck={false} autoCapitalize="none" onChange={(e) => setName(e.target.value.trim())} />
                  {!d.domains.length && <span className="hint">One you already bought, anywhere. Next you get the records to set there.</span>}
                </div>
              )
            )}
          </>
        )}
        {error && (
          <span role="alert" style={{ color: 'var(--del)', fontSize: 13 }}>
            {error.message}
          </span>
        )}
      </Dialog>
    </KitLayer>
  )
}

function One({ d, canEdit, busy, onRemove, onVerify }: { d: Domain; canEdit: boolean; busy: boolean; onRemove: () => void; onVerify: () => void }) {
  const [sure, setSure] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const live = d.state === 'live'
  return (
    <section aria-label={d.name} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: '10px 12px', display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <b style={{ fontWeight: 500, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{live ? <a href={`https://${d.name}`} target="_blank" rel="noreferrer">{d.name}</a> : d.name}</b>
        <span className={live ? 'tag ok' : 'tag'}>{live ? 'Live' : 'Waiting for the records'}</span>
        {!live && (
          <button
            type="button"
            className="btn sm"
            disabled={busy || checking}
            onClick={() => {
              setChecking(true)
              onVerify()
              setTimeout(() => setChecking(false), 1200)
            }}
          >
            {checking ? 'Checking…' : 'Verify DNS'}
          </button>
        )}
        {canEdit && (
          <button type="button" className="btn sm ghost" disabled={busy} onClick={() => (sure ? onRemove() : setSure(true))}>
            {sure ? 'Remove it?' : 'Remove'}
          </button>
        )}
      </div>
      {!live && (
        <>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Where you bought the domain, open its DNS settings and add {d.records.length === 1 ? 'this record' : 'these records'}. Press a value to copy it.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 1.4fr', gap: '6px 12px', fontSize: 12.5, alignItems: 'baseline' }}>
            {['Type', 'Name', 'Value'].map((h) => (
              <span key={h} className="muted">
                {h}
              </span>
            ))}
            {d.records.map((r) =>
              [r.type, r.name, r.value].map((v, i) =>
                i === 0 ? (
                  <span key={r.name + r.type} className="mono">
                    {v}
                  </span>
                ) : (
                  <button
                    key={r.name + r.type + i}
                    type="button"
                    className="mono"
                    title="Copy"
                    style={{ textAlign: 'left', overflowWrap: 'anywhere' }}
                    onClick={() =>
                      void navigator.clipboard.writeText(v).then(
                        () => setCopied(r.type + i),
                        () => setCopied(null),
                      )
                    }
                  >
                    {copied === r.type + i ? 'Copied' : v}
                  </button>
                ),
              ),
            )}
          </div>
          {d.problem && (
            <p className="muted" role="status" style={{ margin: 0, fontSize: 13 }}>
              {d.problem} Checked again by itself; you can close this.
            </p>
          )}
        </>
      )}
    </section>
  )
}
