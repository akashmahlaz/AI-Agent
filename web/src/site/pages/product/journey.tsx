import { useEffect, useRef, useState } from 'react'
import { CHAPTERS } from './product.data'
import { SCENES } from './scenes'

const prefersReduce = () => typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * One task told in six chapters. On wide screens a sticky window beside the
 * chapters shows the scene for the chapter in the middle of the screen; on
 * narrow screens each chapter carries its own small copy of the scene.
 */
export function Journey() {
  const [cur, setCur] = useState(0)
  const [reduce] = useState(prefersReduce)
  const chapters = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const els = chapters.current?.querySelectorAll<HTMLElement>('.ch') ?? []
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setCur(Number((e.target as HTMLElement).dataset.i))), {
      rootMargin: '-45% 0px -45% 0px',
    })
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])

  const Scene = SCENES[cur] ?? SCENES[0]
  return (
    <section className="wrap" id="journey" style={{ paddingTop: 40 }}>
      <div className="sec-head">
        <span className="eyebrow">One task, start to finish</span>
        <h2 className="h2">Follow a real task through the team</h2>
        <p className="lead">This is one task on a checkout codebase, about fourteen minutes of work. Scroll, and the window on the right moves with the story.</p>
      </div>
      <div className="journey">
        <div className="chapters" ref={chapters}>
          {CHAPTERS.map((c, i) => {
            const Mini = SCENES[i] ?? SCENES[0]
            return (
              <article key={c.num} className={i === cur ? 'ch on' : 'ch'} data-i={i}>
                <span className="num">{c.num}</span>
                <h3 className="h3">{c.title}</h3>
                <p>{c.text}</p>
                {c.points && (
                  <ul>
                    {c.points.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                )}
                <div className={`mini paint ${c.paint}`}>
                  <div className="lw">
                    <div className="lw-body">
                      <Mini mini reduce={reduce} />
                    </div>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
        <div className="stage" aria-hidden="false">
          <div className="paint p3">
            <div className="lw" aria-live="polite">
              <div className="lw-bar">
                <div className="dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </div>
                <div className="ttl">
                  <b>Add UPI payments at checkout</b>
                  <small>kirana-app · lc/upi-checkout</small>
                </div>
                <span className="clock">
                  <span className="spin" style={{ visibility: cur === 5 ? 'hidden' : 'visible' }} />
                  <span>{CHAPTERS[cur]?.clock}</span>
                </span>
              </div>
              <div className="rail" aria-hidden="true">
                {CHAPTERS.map((c, k) => (
                  <i key={c.num} className={k <= cur ? 'done' : undefined} />
                ))}
              </div>
              <div className="lw-body">
                <Scene key={cur} reduce={reduce} />
              </div>
              <div className="lw-dock" aria-hidden="true" style={cur === 0 ? { display: 'none' } : undefined}>
                Ask for a change, @mention an agent…
                <div>
                  <span className="chip">
                    <b>kirana-app</b>
                  </span>
                  <span className="chip mono-s">lc/upi-checkout</span>
                  <span className="chip">Team · 4</span>
                  <span className="send">↑</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
