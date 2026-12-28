import '@/app/ui-kit/kit.css'
import './compliance.css'
// Compliance (design: compliance.html): export the workspace or one person's
// data, deletion requests with their deadline clocks, legal holds that stop
// those clocks (the special moment: the clock freezes where it is), how long
// each kind of data lives, downloadable reports and an honest note on what
// we can and can't show a reviewer.
// Four preview states: Filled, Loading, Nothing open and Error. Filled is the
// live workspace (requests, holds, exports and reports from the server); the
// other states draw the sample.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { G, MEMBERS } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { reducedMotion } from '@/app/ui-kit/cx'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { useWorkspaceId } from '@/app/org/workspace'
import { AdminTop } from '../shell'
import { applyEstimate, applyLive, applySample, complianceApi, toRequest, useLiveCompliance } from './compliance.api'
import { addDays, AUDIT_MONTHS, daysBetween, fmtDay, freshHolds, freshRequests, LIFE, REPORTS, TODAY, type DeletionRequest, type Hold } from './compliance.data'
import { HoldDialog, RequestDialog, RunDialog, type NewHold, type NewRequest } from './dialogs'
import { ExportCard } from './export'
import { Requests } from './requests'
import { Holds, Honest, Lifespans, Reports, Strip } from './sections'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'Nothing open'],
  ['error', 'Error'],
] as const
type View = (typeof STATES)[number][0]

const ul = { textDecoration: 'underline', textUnderlineOffset: 3 } as const

const csv = (rows: (string | number)[][]) => rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n')
/** Save a CSV built in the page to the computer. */
function download(name: string, text: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  a.download = name
  document.body.append(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
    a.remove()
  }, 500)
}

const HoldIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M8 1.5v13M2.4 4.8l11.2 6.4M2.4 11.2l11.2-6.4" />
  </svg>
)

export function CompliancePage() {
  const [state, setState] = usePreview(STATES)
  // What is drawn. The first time Filled opens it shows Loading for a moment.
  const [view, setView] = useState<View>(state === 'filled' ? 'loading' : state)
  const loaded = useRef(false)
  const [reqs, setReqs] = useState<DeletionRequest[]>(DESIGN_TOOLS ? freshRequests : [])
  const [holds, setHolds] = useState<Hold[]>(DESIGN_TOOLS ? freshHolds : [])
  // The freeze: a request just held draws once without .held (arming),
  // then with it and a flash.
  const [arming, setArming] = useState<string | null>(null)
  const [flashing, setFlashing] = useState<string | null>(null)
  const [holdOpen, setHoldOpen] = useState(false)
  const [holdFor, setHoldFor] = useState<DeletionRequest | null>(null)
  const [runId, setRunId] = useState<string | null>(null)
  const [runFor, setRunFor] = useState<string | null>(null)
  const [reqOpen, setReqOpen] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [toastNode, toast] = useToast()
  const wsId = useWorkspaceId()
  const isLive = state === 'filled' && !!wsId
  const q = useLiveCompliance(wsId, isLive)
  const live = isLive ? q.data : undefined
  const [sizes, setSizes] = useState<{ ws: string; person: string } | undefined>()
  const fail = useCallback((e: unknown) => toast(e instanceof Error ? e.message : 'That didn’t save. Try again.'), [toast])
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const later = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.current.delete(t)
      fn()
    }, ms)
    timers.current.add(t)
  }, [])
  useEffect(() => {
    const all = timers.current
    return () => all.forEach(clearTimeout)
  }, [])

  // Draw a state, as the design's setState does.
  const show = useCallback((v: View) => {
    setView(v)
    setRetrying(false)
    if (v === 'filled') {
      setReqs(freshRequests())
      setHolds(freshHolds())
    }
    if (v === 'empty') {
      setReqs([])
      setHolds([])
    }
  }, [])

  // The live workspace's records fill the page.
  useEffect(() => {
    if (!isLive) return
    if (q.isError) return setView('error')
    if (!live) return setView('loading')
    const d = applyLive(live)
    setReqs(d.reqs)
    setHolds(d.holds)
    setView('filled')
  }, [isLive, live, q.isError])
  useEffect(() => {
    if (!isLive || !wsId) return
    let on = true
    const mb = (b: number) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : '<1 MB')
    complianceApi.estimate(wsId).then((e) => on && (applyEstimate(e.sizes), true) && setSizes({ ws: mb(e.total), person: '' }), () => {})
    return () => {
      on = false
    }
  }, [isLive, wsId])
  const refresh = useCallback(() => q.refetch(), [q])

  useEffect(() => {
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (isLive || !DESIGN_TOOLS) return
    applySample()
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      show('loading')
      const t = setTimeout(() => show('filled'), 600)
      return () => clearTimeout(t)
    }
    show(state)
  }, [state, show, isLive])

  const patch = (id: string, p: Partial<DeletionRequest>) => setReqs((rs) => rs.map((x) => (x.id === id ? { ...x, ...p } : x)))

  // The special moment: the clock stops where it is.
  const freeze = (r: DeletionRequest, hid: string) => {
    document.getElementById(r.id)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' })
    later(
      () => {
        setArming(r.id)
        patch(r.id, { st: 'held', holdOn: TODAY, hold: hid })
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            setArming(null)
            setFlashing(r.id)
            later(() => setFlashing((f) => (f === r.id ? null : f)), 900)
          }),
        )
        toast(`Clock stopped for ${r.who}. ${r.days - daysBetween(r.on, TODAY)} days will be left when the hold lifts.`)
      },
      reducedMotion() ? 0 : 350,
    )
  }

  const place = (h: NewHold) => {
    if (live && wsId) {
      complianceApi.hold(wsId, h).then(async (res) => {
        setHoldOpen(false)
        const r = reqs.find((x) => res.frozen.includes(x.id))
        const d = await q.refetch()
        if (d.data) setHolds(applyLive(d.data).holds)
        if (r) freeze(r, res.id)
        else toast(`Hold placed on ${h.who}. Nothing it covers will be deleted until you lift it.`)
      }, fail)
      return
    }
    const id = 'h' + Date.now()
    setHolds((x) => [{ id, kind: h.kind, who: h.who, matter: h.matter, by: 'Akashdeep', on: 'Dec 25', review: h.review, keeps: h.kind === 'repo' ? 'every task and audit event in it' : 'everything they started or wrote' }, ...x])
    setHoldOpen(false)
    const r = reqs.find((x) => (x.who === h.who || (x.who === 'A shopper' && h.who === 'data-pipelines')) && (x.st === 'ready' || x.st === 'finding'))
    if (r) freeze(r, id)
    else toast(`Hold placed on ${h.who}. Nothing it covers will be deleted until you lift it.`)
  }

  const lift = (hid: string) => {
    const h = holds.find((x) => x.id === hid)
    if (!h) return
    if (live && wsId) {
      complianceApi.lift(wsId, hid).then((res) => {
        void refresh()
        toast(res.thawed.length ? `Hold lifted. The paused clock runs again, with the paused days added back.` : `Hold lifted on ${h.who}. Normal retention applies again.`)
      }, fail)
      return
    }
    const r = reqs.find((x) => x.hold === hid && x.st === 'held')
    setHolds((x) => x.filter((y) => y.id !== hid))
    let after: DeletionRequest | undefined
    if (r) {
      // The clock runs again, with the paused days added back.
      after = { ...r, on: addDays(r.on, daysBetween(r.holdOn!, TODAY)), st: 'ready', hold: undefined, holdOn: undefined }
      setReqs((rs) => rs.map((x) => (x.id === r.id ? after! : x)))
    }
    toast(r ? `Hold lifted. ${r.who}'s clock runs again, with the paused days added back.` : `Hold lifted on ${h.who}. Normal retention applies again.`, () => {
      setHolds((x) => [h, ...x])
      if (after) patch(after.id, { st: 'held', hold: hid, holdOn: TODAY })
    })
  }

  const review = (id: string) => {
    if (live && wsId) {
      complianceApi.review(wsId, id).then((r) => {
        patch(id, toRequest(r, live.holds))
        toast('Matches checked. Ready to run.')
      }, fail)
      return
    }
    patch(id, { st: 'ready', found: '', scope: [['Mentions in task transcripts', '2'], ['Copies in exports', '0']], note: 'We redact the number in both transcripts and keep the rest of each task.' })
    toast('Both matches checked. Ready to run.')
  }

  const receipt = (id?: string) => {
    const r = reqs.find((x) => x.id === id) ?? reqs.find((x) => x.st === 'done')
    if (live && wsId && r) return void complianceApi.receipt(wsId, r.id, r.who).catch(fail)
    sampleReceipt()
  }
  const sampleReceipt = () => download('deletion-receipt-bruno-costa.csv', csv([['Receipt', 'Person', 'Requested', 'Deleted', 'Backups clear by'], ['del_3be01f77', 'Bruno Costa', 'Nov 12, 2026', 'Dec 8, 2026', 'Jan 7, 2027']]))

  const logRequest = (q: NewRequest) => {
    if (live && wsId) {
      complianceApi.log(wsId, q).then((r) => {
        const x = toRequest(r, live.holds)
        setReqs((rs) => [x, ...rs])
        setReqOpen(false)
        toast(`Clock started for ${q.who}. Due ${fmtDay(addDays(x.on, q.days))}.`)
        // The search runs on the server; read what it found.
        later(() => void refresh(), 2000)
      }, fail)
      return
    }
    const id = 'r' + Date.now()
    const on = addDays(TODAY, -q.ago)
    setReqs((rs) => [{ id, who: q.who, what: q.what, sub: 'Logged by Akashdeep today', on, days: q.days, st: 'finding', found: 'searching transcripts, comments and audit events…' }, ...rs])
    setReqOpen(false)
    later(() => patch(id, { found: MEMBERS.some((m) => m.n === q.who) ? 'found their profile and 88 transcripts' : 'nothing found yet; check with support' }), 1800)
    toast(`Clock started for ${q.who}. Due ${fmtDay(addDays(on, q.days))}.`)
  }

  const report = (i: number) => {
    if (live && wsId) {
      complianceApi.report(wsId, i, REPORTS[i]!.file).then(() => toast('Built from live data just now and saved to your computer.'), fail)
      return
    }
    const data = [
      () => [['Name', 'Email', 'Role', 'Groups', 'Signs in with', 'Status'], ...MEMBERS.map((m) => [m.n, m.e, m.role, m.groups.map((g) => G[g].n).join('; '), m.signin === 'okta' ? 'Okta' : 'GitHub', m.status])],
      () => [['Month', 'Sign-ins', 'Role changes', 'Policy changes', 'Keys and tokens'], ...AUDIT_MONTHS],
      () => [['Data', 'Kept for', 'Notes'], ...LIFE.map((l) => [l.n, l.v, l.note])],
      () => [['Kind', 'Who or what', 'Date', 'Status'], ...reqs.map((r) => ['Deletion request', r.who, fmtDay(r.on), r.st]), ...holds.map((h) => ['Legal hold', h.who, h.on, 'in force'])],
    ][i]!()
    download(REPORTS[i]!.file + '-kirana-labs-2026-12-25.csv', csv(data))
    toast('Built from live data just now and saved to your computer.')
  }

  const openHold = (forId?: string) => {
    setHoldFor(reqs.find((x) => x.id === forId) ?? null)
    setHoldOpen(true)
  }

  return (
    <div className="wrap pg-compliance">
      <AdminTop>
        <button type="button" className="btn" onClick={() => openHold()}>
          <HoldIcon />
          <span className="lw">Place a legal hold</span>
          <span className="ls">Hold</span>
        </button>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>Compliance</h1>
          <p>
            Take out everything your workspace keeps with us, delete what someone asks you to delete, and freeze deletion when a legal matter says keep it. Every step lands in the{' '}
            <Link to={route('/admin/audit')} style={ul}>
              audit log
            </Link>
            .
          </p>
        </div>
      </div>

      {(view === 'filled' || view === 'empty') && (
        <div>
          <Strip reqs={reqs} holds={holds} live={live ? { days: Number(live.retention.days), groups: live.retention.groups.map((g) => `${g.days} for ${g.group}`).join(', '), events: live.audit.events } : undefined} />

          <div className="blk mt">
            <h2>
              Deletion requests <small>Each clock runs from the day you got the request to the deadline you set. A legal hold stops it.</small>
              <span className="sp" />
              <button type="button" className="btn sm" onClick={() => setReqOpen(true)}>
                Log a request
              </button>
            </h2>
            <Requests
              reqs={reqs}
              arming={arming}
              flashing={flashing}
              actions={{
                onHold: openHold,
                onLift: lift,
                onRun: (id) => {
                  setRunFor(id)
                  setRunId(id)
                },
                onReview: review,
                onReceipt: receipt,
              }}
            />
          </div>

          <div className="blk mt">
            <h2>
              Legal holds <small>Nothing under a hold is deleted, by retention or by request, until you lift it.</small>
            </h2>
            <Holds holds={holds} onLift={lift} />
          </div>

          <div className="blk mt">
            <h2>
              How long things live{' '}
              <small>
                Set in{' '}
                <Link to={route('/admin/policies')} style={{ textDecoration: 'underline' }}>
                  Policies
                </Link>
                . A ring means a hold is keeping some of it longer.
              </small>
            </h2>
            <Lifespans held={holds.length > 0} />
          </div>

          <div className="two mt">
            <div className="blk">
              <h2>Export data</h2>
              <div className="card">
                <ExportCard
                  key={live ? 'live' : 'sample'}
                  toast={toast}
                  live={
                    live && wsId
                      ? { start: (b) => complianceApi.startExport(wsId, b), status: (id) => complianceApi.exportStatus(wsId, id), download: complianceApi.download, sizes }
                      : undefined
                  }
                />
                <div className="cfoot">
                  <small>Secrets are never exported, only their names. The link works once, for 24 hours.</small>
                </div>
              </div>
            </div>
            <div className="blk">
              <h2>
                Reports <small>Built from live data when you download</small>
              </h2>
              <Reports onDownload={report} />
            </div>
          </div>

          <Honest />
        </div>
      )}

      {view === 'loading' && (
        <div>
          <div className="strip">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="st sk" style={{ height: 86 }} />
            ))}
          </div>
          <div className="sk mt" style={{ height: 330, borderRadius: 14 }} />
          <div className="sk mt" style={{ height: 200, borderRadius: 14 }} />
        </div>
      )}

      {view === 'error' && (
        <div>
          <div className="errbox">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M8 2l6.5 11.5h-13z" />
              <path d="M8 6.5v3M8 11.6v.1" />
            </svg>
            <span>We couldn't load compliance data. Holds stay in force and no deletion runs while this page is down.</span>
            <span className="sp" />
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setRetrying(true)
                if (isLive) return void q.refetch().finally(() => setRetrying(false))
                later(() => setState('filled'), 800)
              }}
            >
              {retrying ? (
                <>
                  <span className="spin" />
                  Loading
                </>
              ) : (
                'Try again'
              )}
            </button>
          </div>
        </div>
      )}

      <HoldDialog open={holdOpen} forReq={holdFor} reqs={reqs} holds={holds} onClose={() => setHoldOpen(false)} onPlace={place} />
      <RunDialog
        r={reqs.find((x) => x.id === runFor)}
        open={runId != null}
        onClose={() => setRunId(null)}
        onDone={(id) => patch(id, { st: 'done', doneOn: TODAY })}
        run={live && wsId ? async (id) => toRequest(await complianceApi.run(wsId, id), live.holds) : undefined}
      />
      <RequestDialog open={reqOpen} onClose={() => setReqOpen(false)} onLog={logRequest} />
      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
