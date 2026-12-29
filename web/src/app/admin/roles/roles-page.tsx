// /admin/roles: the role strip, the role builder (permissions, limits, the
// plain-words sentence and its reach), who gets the role and what each of
// them gains or loses, and the side-by-side comparison. Filled is the live
// workspace: roles and people come from the server and saving saves there.
// The other preview states show the design's sample.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { Dialog } from '@/app/ui-kit/dialog'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { reducedMotion } from '@/app/ui-kit/cx'
import { getUser } from '@/lib/api'
import { route } from '@/app/org/routes'
import { ORG_ROLE, errText, membersQuery, rolesQuery, wsApi, type ApiRole } from '@/app/org/api'
import { useWorkspaceId, useWorkspaces } from '@/app/org/workspace'
import { ssoQuery } from '../sso/sso.api'
import { PROV, type ProvId } from '../sso/sso.data'
import { AdminTop, useAdminScroller } from '../shell'
import './roles.css'
import { BUILT_IN, CONTRACTOR, DRAFT0, DRAFT_COLOR, DRAFT_NOCUSTOM, MEMBERS_SAMPLE, SIGN_DEFAULT, cloneDraft, setLabels, setPeople, type Draft, type Role } from './roles.data'
import { RoleStrip } from './strip'
import { Builder } from './builder'
import { SentenceCard, SentenceText } from './sentence'
import { Ripple, diffFor } from './ripple'
import { Compare } from './compare'
import { People, Warn } from './icons'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['nocustom', 'Built-in only'],
  ['error', 'Error'],
] as const
type View = (typeof STATES)[number][0]

const roleCopy = (r: Role): Role => ({ ...r, p: [...r.p], people: r.people && [...r.people] })

export function RolesPage() {
  const [state, setState] = usePreview(STATES)
  const [view, setView] = useState<View>(state === 'filled' ? 'loading' : state)
  const loaded = useRef(false)
  const scroller = useAdminScroller()
  const [toastNode, toast] = useToast()
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), [])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  const [roles, setRoles] = useState<Role[]>([])
  const [d, setDraft] = useState<Draft>(() => cloneDraft(DRAFT0))
  // The latest draft, so two quick changes in a row each build on the one before.
  const dRef = useRef(d)
  const setD = useCallback((v: Draft | ((cur: Draft) => Draft)) => {
    const next = typeof v === 'function' ? v(dRef.current) : v
    dRef.current = next
    setDraft(next)
  }, [])
  /** The role open in the builder, if not the draft. */
  const [editing, setEditing] = useState<string | null>(null)
  const [sel, setSel] = useState('draft')
  /** The draft was saved as a role: its card leaves the strip. */
  const [saved, setSaved] = useState(false)
  const stash = useRef<Draft | null>(null)
  const [cmp, setCmp] = useState<string[]>(['Member', 'draft', 'Admin'])
  const [onlyDiff, setOnlyDiff] = useState(false)
  const [nameErr, setNameErr] = useState('')
  const [subNote, setSubNote] = useState<string | null>(null)
  const [saveNote, setSaveNote] = useState('Nothing changes until you save')
  /** Bumped when a role is loaded, so the people list redraws from scratch. */
  const [loadKey, setLoadKey] = useState(0)
  const [permFlash, setPermFlash] = useState<Set<string>>(new Set())
  const [whoFlash, setWhoFlash] = useState<Set<string>>(new Set())
  const [dialog, setDialog] = useState(false)
  const [saving, setSaving] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const headRef = useRef<HTMLHeadingElement>(null)

  // The live workspace (Filled): its roles and people.
  const qc = useQueryClient()
  const wsId = useWorkspaceId()
  const live = state === 'filled' && !!wsId
  const ws = wsId ?? ''
  const rQ = useQuery({ ...rolesQuery(ws), enabled: live })
  const mQ = useQuery({ ...membersQuery(ws), enabled: live })
  // The builder words its options with the workspace's name and company sign-in.
  const wsName = useWorkspaces().current?.name ?? ''
  const sQ = useQuery({ ...ssoQuery(ws), enabled: live, retry: false })
  const conn = sQ.data?.connection
  const idp = conn?.enabled ? (PROV[conn.provider as ProvId]?.n ?? conn.provider) : null
  if (live || !DESIGN_TOOLS) setLabels({ ws: wsName, idp })
  else setLabels(null)
  const liveReady = live && !!rQ.data && !!mQ.data
  /** After a live save, the next data refresh redraws the roles but keeps the builder on the saved role. */
  const keepEditor = useRef(false)
  /** The server's id of each live role, by name. */
  const roleIds = useRef(new Map<string, string>())
  const uidOf = (n: string) => mQ.data?.find((m) => m.name === n)?.id
  const liveRoles = useCallback(
    (rs: ApiRole[], nameOf: (id: string) => string): Role[] =>
      rs.map((r) => {
        if (r.builtIn) {
          const b = BUILT_IN.find((x) => x.n === r.name)!
          return { ...b, p: [...r.permissions] }
        }
        roleIds.current.set(r.name, r.id)
        return {
          n: r.name,
          c: r.colour ?? DRAFT_COLOR,
          d: r.description || 'Custom role.',
          custom: true,
          p: [...r.permissions],
          ends: r.accessEndsDays ?? 0,
          sign: r.signIn === 'sso_or_github' ? 'Okta or GitHub' : SIGN_DEFAULT,
          people: r.people.map(nameOf),
        }
      }),
    [],
  )

  const editRole = roles.find((r) => r.n === editing) ?? null
  const locked = !!editRole?.fixed
  const draftName = d.n.trim() || 'Untitled role'
  const roleP = useCallback((n: string) => (n === 'draft' ? d.p : (roles.find((r) => r.n === n)?.p ?? [])), [d.p, roles])
  const nameOf = (n: string) => (n === 'draft' ? draftName : n)
  const colorOf = (n: string) => (n === 'draft' ? DRAFT_COLOR : roles.find((r) => r.n === n)?.c)
  const diff = (n: string, p = d.p) => diffFor(n, p, roleP)

  /** Open a role (or the draft, with null) in the builder. Built-in roles show their own permissions. */
  const load = useCallback((role: Role | null, next: Draft) => {
    setEditing(role?.n ?? null)
    setD(role?.fixed ? { n: role.n, p: [...role.p], ends: 0, sign: SIGN_DEFAULT, people: [] } : next)
    setNameErr('')
    setSubNote(null)
    setLoadKey((k) => k + 1)
  }, [setD])

  /** Change the draft; with `changed`, rows whose gains or losses change flash. */
  const change = (next: Draft, changed: boolean) => {
    const prev = dRef.current
    if (changed) {
      const fl = new Set(
        next.people.filter((n) => {
          const now = diff(n, next.p)
          const was = prev.people.includes(n) ? diff(n, prev.p) : { g: [], l: [] }
          return now.g.length !== was.g.length || now.l.length !== was.l.length
        }),
      )
      if (fl.size) {
        setWhoFlash(fl)
        later(() => setWhoFlash(new Set()), 700)
      }
    }
    setD(next)
  }

  // The first time Filled opens, the design shows the skeleton for a moment.
  useEffect(() => {
    if (state === 'filled') {
      if (live && (rQ.isError || mQ.isError)) return setView('error')
      if (!liveReady) return setView('loading')
      loaded.current = true
      // No custom roles yet: the design's "built-in only" state, live.
      setView(rQ.data!.roles.some((r) => !r.builtIn) ? 'filled' : 'nocustom')
      return
    }
    if (DESIGN_TOOLS) setPeople(MEMBERS_SAMPLE)
    setView(state)
  }, [state, live, liveReady, rQ.isError, mQ.isError, rQ.data])

  // Each state starts from the sample data, as the design's setState does.
  useEffect(() => {
    if (view !== 'filled' && view !== 'nocustom') return
    const base = BUILT_IN.map(roleCopy)
    if (live && rQ.data && mQ.data) {
      const byId = new Map(mQ.data.map((m) => [m.id, m.name]))
      setPeople(mQ.data.map((m) => ({ n: m.name, role: m.customRole?.name ?? ORG_ROLE[m.role], status: m.status })))
      setRoles(liveRoles(rQ.data.roles, (id) => byId.get(id) ?? ''))
      if (keepEditor.current) {
        keepEditor.current = false
        setLoadKey((k) => k + 1)
        return
      }
    } else setRoles(view === 'filled' ? [...base, roleCopy(CONTRACTOR)] : base)
    setSaved(false)
    stash.current = null
    setSel('draft')
    setCmp(view === 'filled' ? ['Member', 'draft', 'Admin'] : ['Viewer', 'Member', 'Admin'])
    setSaveNote('Nothing changes until you save')
    setOnlyDiff(false)
    // Live, a new role starts blank from Member; the sample's half-made draft is the design's.
    const draft = cloneDraft(view === 'filled' && !live ? DRAFT0 : DRAFT_NOCUSTOM)
    // Live, the draft keeps only people who are in the workspace.
    if (live) draft.people = draft.people.filter((n) => mQ.data?.some((m) => m.name === n))
    load(null, draft)
    if (view === 'nocustom') setSubNote(`${live ? 'This workspace' : 'Kirana Labs'} uses only the built-in roles so far. Start from Member and adjust.`)
    // Reloads only when the view changes or new data arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, load, rQ.data, mQ.data])

  const narrow = () => (scroller?.clientWidth ?? innerWidth) < 1000
  const smooth = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth')

  // ---------- strip
  const pickRole = (n: string) => {
    setSel(n)
    if (n === 'draft') {
      const s = stash.current
      stash.current = null
      load(null, s ?? d)
    } else {
      const r = roles.find((x) => x.n === n)!
      if (!stash.current && !editing && !saved) stash.current = d
      load(r, r.custom ? { n: r.n, p: [...r.p], ends: r.ends ?? 0, sign: r.sign ?? SIGN_DEFAULT, people: [...(r.people ?? [])] } : d)
      if (!cmp.includes(n)) setCmp([...cmp.slice(-3), n])
    }
    if (narrow()) headRef.current?.scrollIntoView({ behavior: smooth() })
  }
  const newRole = () => {
    stash.current = null
    setSaved(false)
    setSel('draft')
    load(null, { n: '', p: ['t.read'], ends: 0, sign: SIGN_DEFAULT, people: [] })
    setTimeout(() => {
      nameRef.current?.focus()
      nameRef.current?.scrollIntoView({ behavior: smooth(), block: 'center' })
    }, 0)
  }

  // ---------- builder
  const toggle = (k: string, on: boolean) => {
    setPermFlash((s) => new Set(s).add(k))
    later(
      () =>
        setPermFlash((s) => {
          const n = new Set(s)
          n.delete(k)
          return n
        }),
      500,
    )
    const c = dRef.current
    change({ ...c, p: on ? [...c.p, k] : c.p.filter((x) => x !== k) }, true)
  }
  const startFrom = (v: string) => {
    const old = d.p
    change({ ...d, p: roleP(v).filter((k) => k !== 'm.owner') }, true)
    toast(`Started from ${v}.`, () => setD((cur) => ({ ...cur, p: old })))
  }

  // ---------- save bar
  const discard = () => {
    if (editRole?.fixed) {
      const base = editRole.n
      setSaved(false)
      setSel('draft')
      stash.current = null
      load(null, { n: base + ' (copy)', p: roleP(base).filter((k) => k !== 'm.owner'), ends: 0, sign: SIGN_DEFAULT, people: [] })
      setTimeout(() => {
        nameRef.current?.focus()
        nameRef.current?.select()
      }, 0)
      return
    }
    if (editRole) {
      load(editRole, { n: editRole.n, p: [...editRole.p], ends: editRole.ends ?? 0, sign: editRole.sign ?? SIGN_DEFAULT, people: [...(editRole.people ?? [])] })
      toast('Back to the saved version.')
      return
    }
    const old = cloneDraft(d)
    load(null, cloneDraft(live ? DRAFT_NOCUSTOM : DRAFT0))
    toast('Draft reset.', () => load(null, old))
  }
  const trySave = () => {
    const nm = d.n.trim()
    const clash = roles.find((r) => r.n.toLowerCase() === nm.toLowerCase() && r.n !== editing)
    if (!nm || clash) {
      setNameErr(!nm ? 'Give the role a name, like Release manager.' : `There\u2019s already a role called ${clash!.n}.`)
      nameRef.current?.focus()
      return
    }
    if (!d.p.length) {
      toast('Turn on at least one permission.')
      return
    }
    setDialog(true)
  }
  const saveGo = () => {
    setSaving(true)
    if (live) {
      const nm = d.n.trim()
      const people = d.people.map(uidOf).filter((x): x is string => !!x)
      const body = {
        name: nm,
        permissions: d.p,
        accessEndsDays: d.ends,
        signIn: d.sign === SIGN_DEFAULT ? 'sso' : 'sso_or_github',
        people,
        ...(editRole ? {} : { colour: DRAFT_COLOR, description: d.ends ? `Custom role. Access ends after ${d.ends} days.` : `Custom role made today by ${getUser()?.name || 'you'}.` }),
      }
      const id = editRole ? roleIds.current.get(editRole.n) : undefined
      const call = id ? wsApi.updateRole(ws, id, body) : wsApi.createRole(ws, body)
      call.then(
        async () => {
          keepEditor.current = true
          if (!editRole) setCmp((c) => c.map((x) => (x === 'draft' ? nm : x)))
          await qc.invalidateQueries({ queryKey: ['workspace', ws] })
          setSaving(false)
          setDialog(false)
          if (!editRole) setSaved(true)
          setSel(nm)
          setEditing(nm)
          stash.current = null
          setSaveNote('Saved just now')
          toast(`${nm} saved${people.length ? ' and given to ' + people.length + ' people' : ''}.`)
        },
        (e: unknown) => {
          setSaving(false)
          setDialog(false)
          toast(errText(e))
        },
      )
      return
    }
    later(() => {
      setSaving(false)
      setDialog(false)
      const nm = d.n.trim()
      const people = [...d.people]
      if (editRole) {
        setRoles((rs) => rs.map((r) => (r.n === editRole.n ? { ...r, n: nm, p: [...d.p], ends: d.ends, sign: d.sign, people } : r)))
      } else {
        const by = getUser()?.name || 'you'
        setRoles((rs) => [
          ...rs,
          { n: nm, c: DRAFT_COLOR, d: d.ends ? `Custom role. Access ends after ${d.ends} days.` : `Custom role made today by ${by}.`, custom: true, p: [...d.p], ends: d.ends, sign: d.sign, people },
        ])
        setSaved(true)
        setCmp((c) => c.map((x) => (x === 'draft' ? nm : x)))
      }
      setSel(nm)
      setEditing(nm)
      stash.current = null
      setLoadKey((k) => k + 1)
      setSaveNote('Saved just now')
      toast(`${nm} saved${people.length ? ' and given to ' + people.length + ' people' : ''}.`)
    }, 800)
  }

  // ---------- compare
  const options = [...roles.map((r) => r.n), ...(saved ? [] : ['draft'])]
  const cols = cmp.filter((c) => options.includes(c))
  const toggleCmp = (n: string) => {
    if (cols.includes(n)) {
      if (cols.length <= 2) return toast('Keep at least two roles to compare.')
      setCmp(cols.filter((c) => c !== n))
    } else {
      if (cols.length >= 4) return toast('Up to four at a time. Take one off first.')
      setCmp([...cols, n])
    }
  }

  const retry = () => {
    setRetrying(true)
    if (state === 'filled') {
      void Promise.all([rQ.refetch(), mQ.refetch()]).finally(() => setRetrying(false))
      return
    }
    later(() => {
      setRetrying(false)
      setState('filled')
    }, 800)
  }

  const head = locked ? `${editRole!.n} ` : editRole ? 'Edit a role ' : 'Build a role '
  const sub =
    subNote ?? (locked ? 'Built in, so it can\u2019t change. Start a custom role from it instead.' : editRole ? `${editRole.n} · ${editRole.people?.length ?? 0} people` : `${draftName} · draft, not saved`)

  return (
    <div className="wrap pg-roles">
      <AdminTop>
        <Link className="btn" to={route('/admin/members')}>
          <People />
          <span className="lw">Assign in Members</span>
          <span className="ls">Members</span>
        </Link>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>Roles</h1>
          <p>A role decides what someone can change. Their groups decide which repositories their agents can open. Build a role from plain permissions and see, person by person, who gains or loses what before anything changes.</p>
        </div>
      </div>

      {(view === 'filled' || view === 'nocustom') && (
        <div>
          <RoleStrip roles={roles} draft={saved ? null : { name: draftName, people: d.people }} sel={sel} onPick={pickRole} onNew={newRole} />

          <div className="blk mt">
            <h2 ref={headRef}>
              {head}
              <small>{sub}</small>
            </h2>
            <div className="bld">
              <Builder
                d={d}
                locked={locked}
                nameRef={nameRef}
                nameErr={nameErr}
                placeholder={view === 'nocustom' ? 'Release manager, Contractor, On-call\u2026' : undefined}
                flash={permFlash}
                onName={(v) => {
                  setNameErr('')
                  setSubNote(null)
                  setD((c) => ({ ...c, n: v }))
                }}
                onFrom={startFrom}
                onToggle={toggle}
                onEnds={(ends) => setD((c) => ({ ...c, ends }))}
                onSign={(sign) => setD((c) => ({ ...c, sign }))}
              />
              <div className="pside">
                <SentenceCard d={d} name={draftName} />
                <Ripple
                  key={loadKey}
                  d={d}
                  name={draftName}
                  locked={locked}
                  diff={(n) => diff(n)}
                  flash={whoFlash}
                  saveNote={saveNote}
                  discardLabel={locked ? 'Duplicate as custom' : 'Discard'}
                  onAdd={(n) => change({ ...dRef.current, people: [...dRef.current.people, n] }, true)}
                  onRemove={(n) => change({ ...dRef.current, people: dRef.current.people.filter((x) => x !== n) }, true)}
                  onDiscard={discard}
                  onSave={trySave}
                />
              </div>
            </div>
          </div>

          <div className="blk mt" id="compare">
            <h2>
              Compare side by side <small>Pick up to four roles. Rows that differ are tinted.</small>
            </h2>
            <Compare options={options} cols={cols} onlyDiff={onlyDiff} nameOf={nameOf} colorOf={colorOf} permsOf={roleP} onToggle={toggleCmp} onOnlyDiff={setOnlyDiff} />
            <p className="muted" style={{ fontSize: 13, marginTop: 12 }}>
              Agents act with the permissions of the person who started the task, inside that person's groups. Nobody's agents can push to a repository; a person opens every pull request.
            </p>
          </div>
        </div>
      )}

      {view === 'loading' && (
        <div>
          <div className="rstrip">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="sk" style={{ height: 124, borderRadius: 14 }} />
            ))}
          </div>
          <div className="bld mt">
            <div className="sk" style={{ height: 620, borderRadius: 14 }} />
            <div className="sk" style={{ height: 420, borderRadius: 16 }} />
          </div>
        </div>
      )}

      {view === 'error' && (
        <div>
          <div className="errbox">
            <Warn />
            <span>We couldn't load roles. Everyone keeps the access they have; you just can't change it from here right now.</span>
            <span className="sp" />
            <button type="button" className="btn sm" onClick={retry}>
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

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title={`Save ${draftName}?`}
        sub={
          d.people.length
            ? `${d.people.length} ${d.people.length === 1 ? 'person moves' : 'people move'} to ${d.n.trim()} straight away. Their running tasks keep going; new ones follow the new role.`
            : 'Nobody has it yet. You can give it out from Members.'
        }
        left="Logged in the audit log, with each change"
        onSubmit={(v) => {
          if (v === 'go') {
            saveGo()
            return false
          }
        }}
        actions={
          <>
            <button className="btn" value="cancel">
              Not yet
            </button>
            <button className="btn pri" value="go" disabled={saving}>
              {saving ? (
                <>
                  <span className="spin" />
                  Saving
                </>
              ) : (
                'Save and apply'
              )}
            </button>
          </>
        }
      >
        <div className="okbox" style={{ background: 'var(--chip)', color: 'var(--soft)' }}>
          <SentenceText d={d} name={draftName} />
        </div>
        {d.people.length > 0 && (
          <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            {d.people.map((n) => {
              const x = diff(n)
              return (
                <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Avatar name={n} size="sm" />
                  <span style={{ flex: 1 }}>{n}</span>
                  <span className="mono" style={{ color: 'var(--add)' }}>
                    +{x.g.length}
                  </span>
                  <span className="mono" style={{ color: 'var(--del)' }}>
                    −{x.l.length}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </Dialog>

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
