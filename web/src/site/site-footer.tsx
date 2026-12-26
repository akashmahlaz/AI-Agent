import { Link } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { usePill, useSeen } from './live'
import { FOOTER } from './nav'
import { SiteLogo } from './site-header'

/** The public site's footer, with every page of the site. */
export function SiteFooter() {
  // The pill asks the status checker only once the footer is near the screen.
  const [ref, seen] = useSeen<HTMLElement>()
  const pill = usePill(seen)
  return (
    <footer className="site-footer" ref={ref}>
      <div className="wrap">
        <div className="cols">
          <div>
            <SiteLogo />
            <p style={{ marginTop: 14, maxWidth: '26ch' }}>Your engineering team, in the cloud.</p>
          </div>
          {FOOTER.map((col) => (
            <div key={col.title}>
              <h4>{col.title}</h4>
              <ul>
                {col.links.map(([to, label]) => (
                  <li key={to}>
                    <Link to={to}>{label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="base">
          <span>© 2026 {NAME}</span>
          <Link className="ok" to="/status" data-level={pill.level}>
            <i />
            {pill.text}
          </Link>
        </div>
      </div>
    </footer>
  )
}
