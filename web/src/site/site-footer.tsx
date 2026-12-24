import { Link } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { FOOTER } from './nav'
import { SiteLogo } from './site-header'

/** The public site's footer, with every page of the site. */
export function SiteFooter() {
  return (
    <footer className="site-footer">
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
          <Link className="ok" to="/status">
            <i />
            All systems working
          </Link>
        </div>
      </div>
    </footer>
  )
}
