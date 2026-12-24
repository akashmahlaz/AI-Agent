import { Link } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { Features } from './features'
import { Hero } from './hero'
import { STACK } from './home.data'
import './home.css'

/** The home page: the live app window, the stack row, four feature rows and a closing band. */
export function HomePage() {
  return (
    <main className="pg-home">
      <Hero />
      <section className="stack wrap">
        <p>Works with the stack you already ship</p>
        <div className="marks">
          {STACK.map((s) => (
            <span key={s}>{s}</span>
          ))}
        </div>
      </section>
      <Features />
      <section className="close" id="close">
        <div className="wrap">
          <h2>Start building with {NAME}</h2>
          <p>Connect a repository and give your first task to the team.</p>
          <Link className="btn" to="/signup">
            Start building
          </Link>
        </div>
      </section>
    </main>
  )
}
