// "In a sentence": what the draft role can and can't do, in plain words, and
// its reach (ten bars). The same sentence is repeated in the save dialog.
import { Fragment } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { reach, type Draft } from './roles.data'

/** A run of the sentence: plain text, or bold. */
type Run = string | { b: string }

/** Join item runs as "a, b and c". */
function joined(items: Run[][], last = 'and'): Run[] {
  return items.flatMap((n, i) => [...(i > 0 ? [i === items.length - 1 ? ` ${last} ` : ', '] : []), ...n])
}

/** Adjacent plain runs become one text node, so the line is set exactly as one string would be. */
function render(runs: Run[]) {
  const out: Run[] = []
  for (const r of runs) {
    const prev = out[out.length - 1]
    if (typeof r === 'string' && typeof prev === 'string') out[out.length - 1] = prev + r
    else out.push(r)
  }
  return out.map((r, i) => (typeof r === 'string' ? <Fragment key={i}>{r}</Fragment> : <b key={i}>{r.b}</b>))
}

/** The sentence itself, as the paragraph's content. */
export function SentenceText({ d, name }: { d: Draft; name: string }) {
  const h = (k: string) => d.p.includes(k)
  const can: Run[][] = []
  const cant: Run[][] = []
  if (h('t.all')) can.push(['see every task'])
  else if (h('t.read')) can.push(['see tasks in their groups'])
  if (h('t.start')) can.push(['start tasks'])
  if (h('t.stop')) can.push(['stop a teammate\u2019s task'])
  if (h('p.open')) can.push(h('p.release') ? ['open pull requests, ', { b: 'release branches included' }] : ['open pull requests'])
  else if (h('p.release')) can.push(['open pull requests to release branches'])
  if (h('p.approve')) can.push([{ b: 'sign off' }, ' for their group'])
  const rp = ['r.env', 'r.secrets', 'r.connect'].filter(h).length
  if (h('r.live')) can.push([{ b: 'change live secrets' }])
  if (rp) can.push([rp === 3 ? 'set up repositories, secrets included' : 'change repository setup'])
  const mp = ['m.invite', 'm.roles', 'm.remove'].filter(h)
  if (mp.length === 3) can.push([{ b: 'manage people' }])
  else if (mp.includes('m.invite')) can.push(['invite people'])
  if (h('m.tokens')) can.push(['manage tokens'])
  if (h('b.manage')) can.push([{ b: 'change billing' }])
  else if (h('b.usage')) can.push(['see usage'])
  if (h('po.edit')) can.push([{ b: 'change policies' }])
  if (h('po.sso')) can.push([{ b: 'change sign-in' }])
  if (h('a.export')) can.push(['export the audit log'])
  else if (h('a.read')) can.push(['read the audit log'])
  if (!mp.length) cant.push(['people'])
  if (!h('b.manage')) cant.push(['billing'])
  if (!h('po.edit')) cant.push(['policies'])
  if (!h('po.sso')) cant.push(['sign-in'])
  const art = /^[aeiou]/i.test(name) ? 'An' : 'A'
  const main: Run[] = [art + ' ', { b: name }, ...(can.length ? [' can ', ...joined(can), '.'] : [' can\u2019t do anything yet. Turn on a permission to begin.'])]
  const tails: string[] = []
  if (cant.length && can.length) tails.push(`They can\u2019t touch ${joined(cant, 'or').join('')}.`)
  if (d.ends) tails.push(`Access ends ${d.ends} days after it\u2019s given.`)
  return (
    <>
      {render(tails.length ? [...main, ' '] : main)}
      {tails.map((t, i) => (
        <Fragment key={t}>
          {i > 0 && ' '}
          <span className="cant">{t}</span>
        </Fragment>
      ))}
    </>
  )
}

export function SentenceCard({ d, name }: { d: Draft; name: string }) {
  const { lv, word } = reach(d.p)
  return (
    <div className="sentence" aria-live="polite">
      <small>In a sentence</small>
      <p>
        <SentenceText d={d} name={name} />
      </p>
      <div className="reach" title="How much of the workspace this role can change">
        <span>Reach</span>
        <span className="bars">
          {Array.from({ length: 10 }, (_, i) => (
            <i key={i} className={cx(i < lv && 'on', i < lv && lv >= 7 && 'hot')} />
          ))}
        </span>
        <span>{word}</span>
      </div>
    </div>
  )
}
