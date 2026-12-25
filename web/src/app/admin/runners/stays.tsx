// "What stays inside, and what doesn't": the two honest lists, the file-names
// switch and the firewall's outbound allow-list.
import { Link } from '@tanstack/react-router'
import { Switch } from '@/app/ui-kit/controls'
import { route } from '@/app/org/routes'
import { NAME } from '@/lib/brand'
import type { ReactNode } from 'react'

const STAYS: [string, string][] = [
  ['The repository and every file the agents open', 'Cloned straight from GitHub to the runner, never through us.'],
  ['Installs, builds and test runs', 'Dependencies come through your own proxy if you set one.'],
  ['Diffs and transcripts', 'Kept in your bucket. People read them through links your runner signs, valid for 15 minutes.'],
  ['Secrets', 'Read from your own secrets manager at the start of a task, held in memory, never written to disk.'],
  ['The branch and pull request', "Pushed from the runner to GitHub with your GitHub app's token."],
]
const LEAVES: [ReactNode, ReactNode][] = [
  [
    'Requests to the model provider',
    <>
      They contain the code the agents read. To keep that inside too, pin the repository to your company endpoint on <Link to={route('/admin/providers')}>Model providers</Link>.
    </>,
  ],
  [`Task status to ${NAME}`, 'Step names, timings and line counts, so the app can show progress. No code and no file contents.'],
  ['Runner health', 'CPU, memory, version and a heartbeat every 15 seconds.'],
  ['File names, only if you allow it', "Off now. On shows file names in the app's task view."],
]

export function Stays({ names, onNames }: { names: boolean; onNames: (on: boolean) => void }) {
  return (
    <section className="sec" id="stays" aria-labelledby="hStays">
      <div className="shead">
        <div className="tx">
          <h2 id="hStays">What stays inside, and what doesn't</h2>
          <p>For tasks on company runners. We would rather you hear the second list from us.</p>
        </div>
      </div>
      <div className="two">
        <div className="card">
          <h3>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="#3fae84" strokeWidth="1.6" aria-hidden>
              <rect x="3" y="7" width="10" height="7" rx="2" />
              <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
            </svg>
            Stays in your network
          </h3>
          <ul>
            {STAYS.map(([a, b]) => (
              <li key={a}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#3fae84" strokeWidth="2" aria-hidden>
                  <path d="M3.5 8.5l3 3 6-7" />
                </svg>
                <span>
                  {a}
                  <small>{b}</small>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="card">
          <h3>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="var(--warn)" strokeWidth="1.6" aria-hidden>
              <path d="M9.5 3H13v3.5M13 3L7.5 8.5M11 9.5V13H3V5h3.5" />
            </svg>
            Leaves it
          </h3>
          <ul>
            {LEAVES.map(([a, b], i) => (
              <li key={i}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--warn)" strokeWidth="1.8" aria-hidden>
                  <path d="M4 8h8" />
                </svg>
                <span>
                  {a}
                  <small>{b}</small>
                </span>
              </li>
            ))}
          </ul>
          <div className="row" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="rl">
              <b>Show file names in the app</b>
              <small>Paths only, never contents.</small>
            </div>
            <div className="rc">
              <Switch id="fnames" checked={names} onChange={onNames} label="Show file names in the app" />
            </div>
          </div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 2 }}>
        <h3 style={{ font: '500 14px var(--sans)', padding: '14px 18px 4px' }}>Your firewall only needs to allow these, outbound on port 443</h3>
        <p style={{ color: 'var(--faint)', fontSize: 12.5, padding: '0 18px 10px' }}>No inbound rules. Runners open the connection, and it carries status only.</p>
        <div className="egress">
          <span className="tag mono">github.com</span>
          <span className="tag mono">api.github.com</span>
          <span className="tag mono">control.{NAME}.example</span>
          <span className="tag mono">your model providers' API hosts</span>
        </div>
      </div>
    </section>
  )
}
