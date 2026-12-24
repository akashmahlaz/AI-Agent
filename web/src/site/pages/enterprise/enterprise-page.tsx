import { Link } from '@tanstack/react-router'
import { useRef } from 'react'
import { useReveal } from '@/site/use-reveal'
import { Console } from './console'
import { Audit, Identity, Layers, Pack, Residency, Rollout, Scale } from './sections'
import { usePolicy } from './use-policy'
import './enterprise.css'

/** The enterprise page: an example admin console, the security model and how a rollout goes. */
export function EnterprisePage() {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  const policy = usePolicy()
  return (
    <main className="pg-ent" ref={root}>
      <section className="atmos pagehead" style={{ paddingBottom: 0 }}>
        <div className="wrap">
          <span className="pill">
            <b />
            For engineering leaders
          </span>
          <h1 className="h1" style={{ margin: '24px auto 0', maxWidth: '15ch' }}>
            Agents for every team. Control stays with you.
          </h1>
          <p className="lead">
            Roll out a team of agents across your organization without handing over your code, your keys or your judgment. You set the rules once. Every task
            follows them.
          </p>
          <div className="ctas">
            <Link className="btn" to="/contact">
              Talk to sales
            </Link>
            <Link className="btn ghost" to="/security">
              Read the security overview
            </Link>
          </div>
        </div>
        <Console policy={policy} />
        <div className="fade" />
      </section>
      <Layers />
      <Identity />
      <Audit />
      <Residency region={policy.st.region} onPick={(r) => policy.set('region', r)} />
      <Scale />
      <Rollout />
      <Pack />
      <section className="atmos close">
        <div className="wrap">
          <h2 className="h2">Give your engineers a team that never sleeps</h2>
          <p className="lead" style={{ marginTop: 16 }}>
            And give your security team the controls they'd design themselves.
          </p>
          <div className="ctas">
            <Link className="btn" to="/contact">
              Talk to sales
            </Link>
            <Link className="btn ghost" to="/product">
              See how it works
            </Link>
          </div>
        </div>
        <div className="fade" />
      </section>
    </main>
  )
}
