import { Link } from '@tanstack/react-router'
import { AppWindow } from './app-window'

export function Hero() {
  return (
    <section className="hero">
      <div className="wrap">
        <a className="pill" href="#features">
          <b aria-hidden="true" />
          Watch every thought, edit and test live
          <span className="go" aria-hidden="true">
            →
          </span>
        </a>
        <h1>Your coding agent, in the cloud</h1>
        <p className="sub">
          Hand it work on your repositories. It plans, writes, tests and checks its own work until it’s done, so you can stay on the work that needs you.
        </p>
        <div className="ctas">
          <Link className="btn" to="/signup">
            Start building
          </Link>
          <a className="link" href="#features">
            See it work{' '}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M3 8h10M9 4l4 4-4 4" />
            </svg>
          </a>
        </div>
      </div>
      <div className="stage">
        <AppWindow />
      </div>
      <div className="fade" aria-hidden="true" />
    </section>
  )
}
