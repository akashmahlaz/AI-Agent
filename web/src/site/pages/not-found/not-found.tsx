import { Link, useLocation } from '@tanstack/react-router'
import { useEffect } from 'react'
import { NAME } from '@/lib/brand'
import { SiteFooter } from '@/site/site-footer'
import { SiteHeader } from '@/site/site-header'
import { TeamSearch } from './team-search'
import '@/site/site.css'
import './not-found.css'

/** A branch leaves the main line and ends at a dashed circle: the page that does not exist. */
function LostBranch() {
  return (
    <svg className="graph" viewBox="0 0 520 150" role="img" aria-label="A branch leaves the main line and ends at a dashed circle: the page that does not exist">
      <defs>
        <linearGradient id="brGrad" x1="0" x2="1">
          <stop offset="0" style={{ stopColor: '#7a8cff' }} />
          <stop offset="1" style={{ stopColor: '#ff5c8a' }} />
        </linearGradient>
      </defs>
      <path className="main" d="M10 112 H510" />
      <path className="br" d="M150 112 C 200 112, 200 52, 250 52 H404" />
      {[40, 150, 300, 420].map((cx) => (
        <circle key={cx} className="c" cx={cx} cy="112" r="8" />
      ))}
      <circle className="cb" cx="270" cy="52" r="7" stroke="#a07cff" />
      <circle className="cb" cx="340" cy="52" r="7" stroke="#e06aa8" />
      <circle className="lost" cx="430" cy="52" r="15" />
      <text x="10" y="142">
        main
      </text>
      <text className="big" x="456" y="57">
        404
      </text>
    </svg>
  )
}

/** The page shown for any address the app has no route for, in the public site's look. */
export function NotFound() {
  const { pathname } = useLocation()
  let asked = pathname.replace(/^\/+|\/+$/g, '')
  try {
    asked = decodeURIComponent(asked)
  } catch {
    // keep the raw path if it is not valid percent-encoding
  }
  useEffect(() => {
    document.title = `Page not found · ${NAME}`
  }, [pathname])

  return (
    <div className="site">
      <SiteHeader />
      <main className="pg-404">
        <section className="atmos stage">
          <div className="wrap grid">
            <div>
              <LostBranch />
              <span className="code">
                <span>GET</span>
                <span>/{asked || 'the-page-you-asked-for'}</span>
                <span>→ 404</span>
              </span>
              <h1>This branch was never merged</h1>
              <p className="lead">
                The page you were looking for doesn't exist, or it moved while nobody was watching. We sent the team to look for it. While they report back, here are the roads that do lead somewhere.
              </p>
              <div className="ctas">
                <Link className="btn" to="/">
                  Back to home
                </Link>
                <Link className="btn ghost" to="/docs">
                  Read the docs
                </Link>
                <Link className="link" to="/status">
                  Check system status
                </Link>
              </div>
            </div>
            <TeamSearch asked={asked} />
          </div>
          <div className="fade" />
        </section>
      </main>
      <SiteFooter />
    </div>
  )
}
