import { Link } from '@tanstack/react-router'
import { Install } from '@/site/love/install'
import { LoveScreen } from '@/site/love/love-screen'

/** love, the terminal agent: its own screen while it fixes a bug, and the line that installs it. */
export function LoveSection() {
  return (
    <section className="love" id="terminal">
      <div className="wrap">
        <div className="lh">
          <h2>At home in your terminal, too</h2>
          <div>
            <p>
              Type <code>love</code> in any project. The same agent works right there on your files, shows every step, and asks before it goes further than the
              folder.
            </p>
            <Install />
            <Link className="link" to="/terminal">
              See what love can do{' '}
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M3 8h10M9 4l4 4-4 4" />
              </svg>
            </Link>
          </div>
        </div>
        <div className="paint p2">
          <LoveScreen
            scene="fix"
            about="A session in the terminal: asked to fix a coupon that comes off after tax, love reads the cart, writes a test that fails, changes one line and shows that 2 tests passed."
          />
        </div>
      </div>
    </section>
  )
}
