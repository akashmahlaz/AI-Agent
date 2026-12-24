import { type History, type PolicyKey, REGION_CODE, type Region, devText } from './enterprise.data'
import type { PolicyState } from './use-policy'

function Seg<V extends string>({ label, value, options, onPick }: { label: string; value: V; options: [V, string][]; onPick: (v: V) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={v === value} onClick={() => onPick(v)}>
          {text}
        </button>
      ))}
    </div>
  )
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return <button className="tog" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
}

function Control({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="ctl">
      <div>
        <b>{title}</b>
        <small>{hint}</small>
      </div>
      {children}
    </div>
  )
}

/** One line of policy.yaml; flashes when it's the setting that just changed. */
function Line({ k, v, flash, note }: { k: string; v: string | number | boolean; flash: boolean; note?: string }) {
  return (
    <span className={flash ? 'flash' : ''}>
      <span className="k">{k}:</span> <span className="v">{String(v)}</span>
      {note && (
        <>
          {' '}
          <span className="c"># {note}</span>
        </>
      )}
    </span>
  )
}

function Yaml({ policy }: { policy: PolicyState }) {
  const { st, changed } = policy
  const f = (k: PolicyKey) => changed === k
  return (
    <pre key={policy.version}>
      <span className="c"># applies to every task</span>
      {'\n'}
      <span className="k">pull_requests:</span>
      {'\n  '}
      <Line k="opened_by" v="human" flash={false} note="always" />
      {'\n  '}
      <Line k="second_approval" v={st.approval} flash={f('approval')} />
      {'\n'}
      <span className="k">data:</span>
      {'\n  '}
      <Line k="region" v={REGION_CODE[st.region]} flash={f('region')} />
      {'\n  '}
      <Line k="history_days" v={st.history} flash={f('history')} />
      {'\n'}
      <span className="k">models:</span>
      {'\n  '}
      <Line k="approved_only" v={st.providers} flash={f('providers')} />
      {'\n'}
      <span className="k">limits:</span>
      {'\n  '}
      <Line k="parallel_tasks_per_member" v={st.parallel} flash={f('parallel')} />
      {'\n'}
      <span className="k">audit:</span>
      {'\n  '}
      <Line k="stream" v={st.stream} flash={f('stream')} />
    </pre>
  )
}

const NAV = ['Policies', 'Members', 'Repositories', 'Model providers', 'Audit log', 'Billing']

/** An example admin console: change a policy and watch the YAML, the developer view and the audit tail follow. */
export function Console({ policy }: { policy: PolicyState }) {
  const { st, set, tail } = policy
  return (
    <div className="console-stage">
      <div className="console">
        <nav className="c-nav" aria-label="Admin sections (example)">
          <div className="org">
            <i aria-hidden="true" />
            Your organization
          </div>
          {NAV.map((n, i) => (
            <a key={n} aria-current={i === 0 ? 'page' : undefined}>
              {n}
            </a>
          ))}
          <small>Admin console · example</small>
        </nav>
        <div className="c-main">
          <h3>Policies</h3>
          <p>Applies to every task in the organization. Try changing something.</p>
          <div className="ctl locked">
            <div>
              <b>A person opens every pull request</b>
              <small>Agents can never push to a branch on GitHub, open a pull request or merge on their own. This is how the product works, not a setting.</small>
            </div>
            <span className="lock">
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="3" y="7" width="10" height="7" rx="1.5" />
                <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
              </svg>
              Always on
            </span>
          </div>
          <Control title="Data region" hint="Where workspaces run and task data is stored.">
            <Seg<Region>
              label="Data region"
              value={st.region}
              options={[
                ['us', 'United States'],
                ['eu', 'EU'],
                ['in', 'India'],
              ]}
              onPick={(v) => set('region', v)}
            />
          </Control>
          <Control title="Approved model providers only" hint="Members can only use keys and endpoints an admin has added.">
            <Toggle label="Approved model providers only" on={st.providers} onChange={(v) => set('providers', v)} />
          </Control>
          <Control title="Second approval before a pull request" hint="A teammate approves the review before the owner can open it.">
            <Toggle label="Second approval before a pull request" on={st.approval} onChange={(v) => set('approval', v)} />
          </Control>
          <Control title="Parallel tasks per member" hint="How many tasks one person can run at once.">
            <div className="rng">
              <input
                type="range"
                min="1"
                max="20"
                value={st.parallel}
                aria-label="Parallel tasks per member"
                onChange={(e) => set('parallel', Number(e.target.value))}
              />
              <output>{st.parallel}</output>
            </div>
          </Control>
          <Control title="Keep task history" hint="Threads, diffs and logs. Workspaces are deleted when a task closes.">
            <Seg<History>
              label="Keep task history"
              value={st.history}
              options={[
                ['30', '30 days'],
                ['90', '90 days'],
                ['365', '1 year'],
              ]}
              onPick={(v) => set('history', v)}
            />
          </Control>
          <Control title="Stream audit events" hint="Send every event to your log platform as it happens.">
            <Toggle label="Stream audit events" on={st.stream} onChange={(v) => set('stream', v)} />
          </Control>
        </div>
        <aside className="c-side" aria-label="Live policy preview">
          <div className="file">
            <div className="file-h">
              <b>policy.yaml</b>
              <span>Saved · versioned</span>
            </div>
            <Yaml policy={policy} />
          </div>
          <div className="dev" aria-live="polite">
            <b>What your developers notice</b>
            <span>{devText(st, policy.changed)}</span>
          </div>
          <div className="tail" aria-live="polite">
            {tail.map((l) => (
              <div key={l.key}>{l.text}</div>
            ))}
          </div>
        </aside>
      </div>
      <p className="hint">An example console. Every change becomes a versioned policy and an audit event.</p>
    </div>
  )
}
