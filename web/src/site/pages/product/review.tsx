import { NAME } from '@/lib/brand'
import { Link } from '@tanstack/react-router'
import { Ck, Delta, Lock, WhoTag } from './bits'
import { REVIEW_POINTS } from './product.data'
import { DiffLine } from './scenes'

const CHECKS = ['212 tests passed', '14 new tests', 'Type check and lint clean', 'Reviewed, 1 note resolved']
const FILES: [string, number, number?][] = [
  ['PaymentMethods.tsx', 118, 22],
  ['upi.ts', 96],
  ['create.ts', 41, 17],
]

export function ReviewSection() {
  return (
    <section className="sec wrap review" id="review">
      <div className="sec-head reveal">
        <span className="eyebrow">Review</span>
        <h2 className="h2">Read it like a teammate's work</h2>
        <p className="lead">
          Every change arrives with what was done in plain words, what was tested, and what is worth a second look. You read, you ask for changes, or you open the
          pull request.
        </p>
      </div>
      <div className="paint p4 reveal" style={{ marginTop: 48 }}>
        <div className="rv-win">
          <aside className="rv-side">
            <div>
              <h4>Summary</h4>
              <p>
                UPI is added as a payment method with VPA validation. Checkout orders methods by shipping country, so India sees UPI first. Customers with no
                country see UPI last.
              </p>
            </div>
            <div>
              <h4>Checks</h4>
              <ul>
                {CHECKS.map((c) => (
                  <li key={c}>
                    <Ck />
                    {c}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Files</h4>
              <ul className="mono-s" style={{ fontSize: 12 }}>
                {FILES.map(([name, add, del]) => (
                  <li key={name}>
                    {name}{' '}
                    <span className="a" style={{ marginLeft: 'auto' }}>
                      +{add}
                    </span>
                    {del !== undefined && <span className="d">−{del}</span>}
                  </li>
                ))}
                <li style={{ color: 'var(--faint)' }}>+6 more</li>
              </ul>
            </div>
          </aside>
          <div className="rv-main">
            <div className="card">
              <div className="card-h">
                <b className="mono-s">src/checkout/PaymentMethods.tsx</b>
                <span className="r">
                  <Delta add={118} del={22} />
                </span>
              </div>
              <DiffLine n={40} sign=" " code="export function PaymentMethods({ country }) {" />
              <DiffLine n={41} sign="−" kind="del" code="  const methods = [card, netbanking]" />
              <DiffLine n={41} sign="+" kind="add" code="  const inIndia = country === 'IN'" />
              <DiffLine n={42} sign="+" kind="add" code="  const methods = inIndia" />
              <DiffLine n={43} sign="+" kind="add" code="    ? [upi, card, netbanking]" />
              <DiffLine n={44} sign="+" kind="add" code="    : [card, netbanking, upi]" />
              <div className="note">
                <WhoTag />
                <div>
                  <b style={{ fontWeight: 500 }}>{NAME}</b> · Checked that saved cards still show first for returning customers outside India. Renamed{' '}
                  <code className="mono-s">isIN</code> to <code className="mono-s">inIndia</code> to match the rest of the file.
                </div>
              </div>
              <DiffLine n={45} sign=" " code="  return <MethodList methods={methods} />" />
            </div>
            <div className="rv-foot">
              <span className="gate">
                <Lock />
                Still in the workspace. Your repository is unchanged.
              </span>
              <Link className="pr-btn" to="/chat">
                Open in the app
              </Link>
            </div>
          </div>
        </div>
      </div>
      <div className="three reveal">
        {REVIEW_POINTS.map(([b, p]) => (
          <div key={b}>
            <b>{b}</b>
            <p>{p}</p>
          </div>
        ))}
      </div>
    </section>
  )
}
