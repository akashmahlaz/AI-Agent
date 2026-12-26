// The Groups tab: what a group is, one card per group (lead, members,
// repositories, hours) and "New group"; plus the dialog that manages a group.
import { useState } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { Dialog } from '@/app/ui-kit/dialog'
import { short } from '@/app/org/api'
import { useMembersCtx } from './members-ctx'
import type { PGroup, Person } from './members.data'
import { Folder, Person1, Plus } from './icons'

export function GroupsPanel({ view, groups, members, onEdit }: { view: string; groups: PGroup[]; members: Person[]; onEdit: (id: string | null) => void }) {
  return (
    <>
      <div className="gexpl">
        <div>
          <span className="ic">
            <Folder s={15} />
          </span>
          <span>
            <b>A group is a set of repositories</b>When someone in Payments starts a task, the agents can open <code>billing-api</code> and <code>kirana-app</code>, and nothing else.
          </span>
        </div>
        <div>
          <span className="ic">
            <Person1 />
          </span>
          <span>
            <b>Leads approve for their group</b>Where a policy asks for a second person, the group lead is asked first. Okta groups keep membership in sync.
          </span>
        </div>
      </div>
      <div className="ggrid">
        {view === 'loading' ? (
          Array.from({ length: 6 }, (_, i) => (
            <div className="gcard" key={i} style={{ '--gc': 'var(--line2)', minHeight: 200 } as React.CSSProperties}>
              <span className="sk row-sk" style={{ width: '40%' }} />
              <span className="sk row-sk" style={{ width: '80%', height: 10 }} />
              <span className="sk row-sk" style={{ width: '60%', height: 10 }} />
            </div>
          ))
        ) : (
          <>
            {groups.map((g) => {
              const ms = members.filter((m) => m.groups.includes(g.id))
              const hrs = ms.reduce((a, m) => a + m.hrs, 0)
              return (
                <div className="gcard" key={g.id} style={{ '--gc': g.c } as React.CSSProperties}>
                  <div className="gh">
                    <span>
                      <b>{g.n}</b>
                      <small>{g.d}</small>
                    </span>
                    <button type="button" className="btn sm" onClick={() => onEdit(g.id)}>
                      Manage
                    </button>
                  </div>
                  <div className="lead">
                    <Avatar name={g.lead} size="sm" />
                    <span>
                      <b>{g.lead}</b> leads
                    </span>
                  </div>
                  <div className="mem">
                    <span className="stack">
                      {ms.slice(0, 6).map((m) => (
                        <Avatar key={m.id} name={m.n} size="sm" />
                      ))}
                    </span>
                    {`${ms.length} members`}
                  </div>
                  <div className="rp">
                    {g.repos.map((r) => (
                      <code key={r}>{short(r)}</code>
                    ))}
                  </div>
                  <div className="gf">
                    <span>Hours this month</span>
                    <b>{hrs.toLocaleString()}</b>
                  </div>
                </div>
              )
            })}
            <button type="button" className="gcard gnew" onClick={() => onEdit(null)}>
              <Plus s={20} w={1.5} />
              <b style={{ fontWeight: 500 }}>New group</b>
              <small style={{ fontSize: 12.5, maxWidth: '28ch' }}>Give a team its own repositories and a lead.</small>
            </button>
          </>
        )}
      </div>
    </>
  )
}

/** Manage a group (or make a new one): name, lead, repositories, the Okta group it follows. */
export function GroupDialog({
  group,
  groups,
  members,
  onClose,
  onSave,
}: {
  group: PGroup | null
  groups: PGroup[]
  members: Person[]
  onClose: () => void
  onSave: (v: { n: string; lead: string; repos: string[] }) => void
}) {
  const [name, setName] = useState(group?.n ?? '')
  const [bad, setBad] = useState(false)
  const pool = group ? members.filter((m) => m.groups.includes(group.id)) : members.filter((m) => m.role !== 'Viewer')
  const [lead, setLead] = useState(group ? group.lead : '')
  const [repos, setRepos] = useState<string[]>(group ? group.repos : [])
  const { repos: REPOS, ws, idp } = useMembersCtx()
  return (
    <Dialog
      open
      noValidate
      title={group ? group.n : 'New group'}
      sub="Members of this group can hand these repositories to the agents."
      onClose={onClose}
      onSubmit={(v, e) => {
        if (v === 'cancel') return
        const n = name.trim()
        if (!n) {
          setBad(true)
          ;(e.currentTarget.querySelector('#geName') as HTMLInputElement | null)?.focus()
          return false
        }
        onSave({ n, lead, repos: REPOS.filter((r) => repos.includes(r)) })
      }}
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="save">
            {group ? 'Save group' : 'Create group'}
          </button>
        </>
      }
    >
      <div className="fld">
        <label htmlFor="geName">Name</label>
        <input
          className={'inp' + (bad ? ' bad' : '')}
          id="geName"
          value={name}
          autoFocus
          onChange={(e) => {
            setName(e.target.value)
          }}
        />
        {bad && <span className="err">Give the group a name.</span>}
      </div>
      <div className="fld">
        <label htmlFor="geLead">Lead</label>
        <select className="sel" id="geLead" value={lead} onChange={(e) => setLead(e.target.value)}>
          {!group && <option value="">Choose a lead</option>}
          {pool.map((m) => (
            <option key={m.id}>{m.n}</option>
          ))}
        </select>
        <span className="hint">Asked first when a pull request needs a second person.</span>
      </div>
      <div className="fld">
        <span className="lb">Repositories</span>
        <div className="repos">
          {REPOS.map((r) => (
            <label className="repo" style={{ cursor: 'pointer' }} key={r}>
              <input type="checkbox" className="cb" value={r} checked={repos.includes(r)} onChange={(e) => setRepos((rs) => (e.target.checked ? [...rs, r] : rs.filter((x) => x !== r)))} />
              <code>{short(r)}</code>
              <small>
                {groups
                  .filter((x) => x.repos.includes(r) && x.id !== group?.id)
                  .map((x) => x.n)
                  .join(', ') || 'no other group'}
              </small>
            </label>
          ))}
        </div>
      </div>
      {!ws ? (
        <div className="fld">
          <span className="lb">Synced from Okta</span>
          <div className="dline">
            <span className="grow">
              <span className="mono">{group ? 'eng-' + group.id : 'Not linked yet'}</span>
              <small>Membership follows this Okta group. Change people there.</small>
            </span>
            <span className="tag ok">
              <i />
              Synced
            </span>
          </div>
        </div>
      ) : (
        group?.scim && (
          <div className="fld">
            <span className="lb">{`Synced from ${idp ?? 'your identity provider'}`}</span>
            <div className="dline">
              <span className="grow">
                <span className="mono">{group.scim}</span>
                <small>{`Membership follows this ${idp ?? 'identity provider'} group. Change people there.`}</small>
              </span>
              <span className="tag ok">
                <i />
                Synced
              </span>
            </div>
          </div>
        )
      )}
    </Dialog>
  )
}
