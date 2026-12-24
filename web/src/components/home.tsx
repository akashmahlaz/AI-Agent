import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { NAME } from '@/lib/brand'
import './home.css'

// The approved home page, kept as its exact markup so it stays pixel for pixel
// the design. Links to app routes navigate inside the app; the other pages are
// static files in public/.
const MARKUP = "<header>\n<div class=\"wrap\">\n<nav aria-label=\"Main\">\n<a class=\"logo\" href=\"/\"><i aria-hidden=\"true\"></i><span data-name>{NAME}</span></a>\n<div class=\"menu\"><a href=\"/product.html\">Product</a><a href=\"/enterprise.html\">Enterprise</a><a href=\"/pricing.html\">Pricing</a><a href=\"/customers.html\">Customers</a><a href=\"/docs.html\">Docs</a><a href=\"/blog.html\">Blog</a></div>\n<div class=\"right\"><a class=\"ghost\" href=\"/login\">Log in</a><a class=\"btn\" href=\"/signup\">Start building</a></div>\n</nav>\n</div>\n</header>\n<main>\n<section class=\"hero\">\n<div class=\"wrap\">\n<a class=\"pill\" href=\"#features\"><b aria-hidden=\"true\"></b>Agents now work as a team on one task<span class=\"go\" aria-hidden=\"true\">\u2192</span></a>\n<h1>Your engineering team, in the cloud</h1>\n<p class=\"sub\">Send agents to work on your repositories. They plan, write, test and review in parallel, so you can stay on the work that needs you.</p>\n<div class=\"ctas\">\n<a class=\"btn\" href=\"/signup\">Start building</a>\n<a class=\"link\" href=\"#features\">See it work <svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" aria-hidden=\"true\"><path d=\"M3 8h10M9 4l4 4-4 4\"/></svg></a>\n</div>\n</div>\n<div class=\"stage\">\n<div class=\"win\" role=\"img\" aria-label=\"The app: four tasks running, an agent conversation with a summary of 9 edited files, and a team of agents planning, coding, testing and reviewing together\">\n<div class=\"bar\">\n<div class=\"dots\" aria-hidden=\"true\"><i></i><i></i><i></i></div>\n<span class=\"crumb\">kirana-app / <b>Add UPI payments at checkout</b></span>\n<div class=\"r\"><span class=\"chip\">\u2442 main</span><span class=\"chip live\"><i></i>4 agents working</span></div>\n</div>\n<div class=\"prog\" aria-hidden=\"true\"><i id=\"prog\"></i></div>\n<div class=\"body\">\n<aside class=\"side\">\n<div class=\"newt\">\uff0b New task</div>\n<div class=\"grp\">Running</div>\n<div class=\"task on\"><span class=\"spin\"></span>Add UPI payments<small id=\"t1\">12m</small></div>\n<div class=\"task\"><span class=\"spin\" style=\"border-top-color:#7a8cff\"></span>Fix flaky login test<small>4m</small></div>\n<div class=\"task\"><span class=\"spin\" style=\"border-top-color:#ff5c8a\"></span>Upgrade to React 19<small>21m</small></div>\n<div class=\"grp\">Ready for review</div>\n<div class=\"task\"><svg class=\"ok\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M2.5 6.2 5 8.5l4.5-5\"/></svg>Hindi language menu</div>\n<div class=\"task\"><svg class=\"ok\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M2.5 6.2 5 8.5l4.5-5\"/></svg>Invoice GST rounding</div>\n<div class=\"task\"><svg class=\"ok\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M2.5 6.2 5 8.5l4.5-5\"/></svg>Faster search index</div>\n</aside>\n<div class=\"main\">\n<div class=\"thread\">\n<div class=\"me\">Add UPI as a payment option at checkout. Show it first for customers in India, keep cards first everywhere else.</div>\n<ul class=\"plan\">\n<li><svg class=\"ok\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M2.5 6.2 5 8.5l4.5-5\"/></svg>Read 23 files in <code style=\"font:12.5px var(--mono)\">src/checkout</code></li>\n<li><svg class=\"ok\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M2.5 6.2 5 8.5l4.5-5\"/></svg>Split the work across 4 agents</li>\n<li><span class=\"spin\"></span>Running the full test suite</li>\n</ul>\n<div class=\"worked\">Worked for 12m 40s \u203a</div>\n<p class=\"msg\">UPI is added as a payment method with VPA validation. Checkout now orders methods by the shipping country, so India sees <code>UPI</code> first. I added 14 tests and updated the order summary.</p>\n<div class=\"diff\">\n<div class=\"dh\"><span class=\"ic\">\u00b1</span><div><b>Edited 9 files</b><div class=\"n\"><span class=\"add\">+412</span> <span class=\"del\">\u221288</span></div></div><span class=\"rv\">Review</span></div>\n<div class=\"fr\"><span>src/checkout/<b style=\"color:#fff;font-weight:500\">PaymentMethods.tsx</b></span><span><span class=\"add\">+118</span> <span class=\"del\">\u221222</span></span></div>\n<div class=\"fr\"><span>src/checkout/<b style=\"color:#fff;font-weight:500\">upi.ts</b></span><span><span class=\"add\">+96</span></span></div>\n<div class=\"fr dim\"><span>+7 more</span><span></span></div>\n</div>\n</div>\n<div class=\"composer\">\n<p>Ask for a change, @mention an agent\u2026</p>\n<div class=\"row\"><span class=\"chip\">kirana-app</span><span class=\"chip\">\u2442 main</span><span class=\"chip\">Team \u00b7 4 agents</span><span class=\"send\" aria-hidden=\"true\">\u2191</span></div>\n</div>\n</div>\n<aside class=\"team\">\n<div class=\"th\"><b>Team</b><span class=\"chip live\"><i></i>Live</span></div>\n<div class=\"feed\" id=\"feed\"></div>\n</aside>\n</div>\n</div>\n</div>\n<div class=\"fade\" aria-hidden=\"true\"></div>\n</section>\n<section class=\"stack wrap\">\n<p>Works with the stack you already ship</p>\n<div class=\"marks\"><span>TypeScript</span><span>Python</span><span>Rust</span><span>Go</span><span>Swift</span><span>Kotlin</span><span>Java</span><span>Ruby</span></div>\n</section>\n<section class=\"feat\" id=\"features\">\n<div class=\"wrap\">\n<h2>The best way to build with agents</h2>\n<div class=\"rows\">\n<div class=\"row\">\n<div class=\"copy\"><h3>Built for real engineering work</h3><p>Hand over the stubborn bug, the refactor nobody wants, or the whole feature. Agents read your code, make a plan, and run your tests before they hand anything back.</p></div>\n<div class=\"paint p1\">\n<div class=\"card\">\n<div class=\"t\">Fix the flaky login test <span style=\"color:var(--faint)\">\u00b7\u00b7\u00b7</span></div>\n<div class=\"me2\">The login test fails about one run in ten on CI. Find out why and fix it properly.</div>\n<div class=\"wk\">Worked for 8m \u203a</div>\n<p class=\"tx\">The test raced the session refresh. I made the refresh awaitable and added a test that reproduces the race. 200 runs in a row now pass.</p>\n<div class=\"float\">\n<div class=\"h\"><b>Edited 4 files</b><span class=\"n\"><span style=\"color:#16a34a\">+96</span> <span style=\"color:#dc2626\">\u221231</span></span><span class=\"rv\">Review</span></div>\n<div class=\"f\"><span>auth/session.ts</span><span><span class=\"a\">+42</span> <span class=\"d\">\u221218</span></span></div>\n<div class=\"f\"><span>tests/login.test.ts</span><span><span class=\"a\">+38</span> <span class=\"d\">\u22129</span></span></div>\n</div>\n</div>\n</div>\n</div>\n<div class=\"row flip\">\n<div class=\"copy\"><h3>A team of agents, not a single bot</h3><p>A planner splits the work, coders take a part each, a tester breaks it on purpose, and a reviewer reads every line. You follow along and step in whenever you like.</p></div>\n<div class=\"paint p2\">\n<div class=\"agents\">\n<div class=\"ag\"><span class=\"av\" style=\"background:#ffd0b5\">P</span><div><b>Planner</b><p>Split UPI work into 3 parts</p></div><span class=\"st\"><i></i>done</span></div>\n<div class=\"ag\"><span class=\"av\" style=\"background:#c9d6ff\">C</span><div><b>Coder</b><p>Writing the VPA field and validation</p></div><span class=\"st\"><i class=\"w\"></i>working</span></div>\n<div class=\"ag\"><span class=\"av\" style=\"background:#ffc7da\">T</span><div><b>Tester</b><p>14 new tests, 2 edge cases found</p></div><span class=\"st\"><i class=\"w\"></i>working</span></div>\n<div class=\"ag\"><span class=\"av\" style=\"background:#d2f0e4\">R</span><div><b>Reviewer</b><p>Waiting for the first draft</p></div><span class=\"st\"><i style=\"background:#b1b2ba\"></i>queued</span></div>\n</div>\n</div>\n</div>\n<div class=\"row\">\n<div class=\"copy\"><h3>Keeps going when you close the laptop</h3><p>Every task runs in its own cloud workspace. Start something on your desk, check on it from your phone, and come back to finished work.</p></div>\n<div class=\"paint p3\">\n<div class=\"phone\" aria-hidden=\"true\">\n<div class=\"screen\">\n<div class=\"note\"><i></i><div><b>Add UPI payments</b><br>Ready for your review</div></div>\n<h4>Tasks</h4>\n<div class=\"mt\"><span class=\"spin\"></span>Upgrade to React 19<small>21m</small></div>\n<div class=\"mt\"><span class=\"spin\" style=\"border-top-color:#7a8cff\"></span>Fix flaky login test<small>4m</small></div>\n<div class=\"mt\"><svg class=\"ok\" width=\"12\" height=\"12\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M2.5 6.2 5 8.5l4.5-5\"/></svg>Add UPI payments<small>done</small></div>\n<div class=\"mt\"><svg class=\"ok\" width=\"12\" height=\"12\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M2.5 6.2 5 8.5l4.5-5\"/></svg>Hindi language menu<small>done</small></div>\n<div class=\"mt\"><svg class=\"ok\" width=\"12\" height=\"12\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M2.5 6.2 5 8.5l4.5-5\"/></svg>Invoice GST rounding<small>done</small></div>\n</div>\n</div>\n</div>\n</div>\n<div class=\"row flip\">\n<div class=\"copy\"><h3>Review with confidence</h3><p>Every change arrives with a plain summary, the test results and comments from the reviewer agent. You read it like a teammate's work and merge when you're happy.</p></div>\n<div class=\"paint p4\">\n<div class=\"code\">\n<div class=\"ch\"><b>PaymentMethods.tsx</b><span style=\"color:var(--faint)\">+118 \u221222</span></div>\n<div class=\"ln\"><span>41</span><span>export function PaymentMethods({ country }) {</span></div>\n<div class=\"ln d\"><span>42</span><span>-  const methods = [card, netbanking]</span></div>\n<div class=\"ln a\"><span>42</span><span>+  const methods = country === 'IN'</span></div>\n<div class=\"ln a\"><span>43</span><span>+    ? [upi, card, netbanking]</span></div>\n<div class=\"ln a\"><span>44</span><span>+    : [card, netbanking, upi]</span></div>\n<div class=\"cm\"><span class=\"av\" style=\"background:#d2f0e4\">R</span><div><b style=\"font-weight:500\">Reviewer</b> \u00b7 Looks right. I checked that saved cards still show first for returning users outside India.</div></div>\n<div class=\"ln\"><span>45</span><span>   return &lt;MethodList methods={methods} /&gt;</span></div>\n<div class=\"ln\"><span>46</span><span> }</span></div>\n</div>\n</div>\n</div>\n</div>\n</div>\n</section>\n<section class=\"close\" id=\"close\">\n<div class=\"wrap\">\n<h2>Start building with <span data-name>{NAME}</span></h2>\n<p>Connect a repository and give your first task to the team.</p>\n<a class=\"btn\" href=\"/signup\">Start building</a>\n</div>\n</section>\n</main>\n<footer class=\"site-footer\"><div class=\"wrap\"><div class=\"cols\">\n<div><a class=\"logo\" href=\"/\"><i aria-hidden=\"true\"></i><span data-name>{NAME}</span></a><p style=\"margin-top:14px;max-width:26ch\">Your engineering team, in the cloud.</p></div>\n<div><h4>Product</h4><ul><li><a href=\"/product.html\">Overview</a></li><li><a href=\"/pricing.html\">Pricing</a></li><li><a href=\"/enterprise.html\">Enterprise</a></li><li><a href=\"/changelog.html\">Changelog</a></li><li><a href=\"/download.html\">Download</a></li></ul></div><div><h4>Resources</h4><ul><li><a href=\"/docs.html\">Docs</a></li><li><a href=\"/blog.html\">Blog</a></li><li><a href=\"/customers.html\">Customers</a></li><li><a href=\"/status.html\">Status</a></li></ul></div><div><h4>Company</h4><ul><li><a href=\"/about.html\">About</a></li><li><a href=\"/careers.html\">Careers</a></li><li><a href=\"/contact.html\">Contact</a></li><li><a href=\"/security.html\">Security</a></li></ul></div><div><h4>Legal</h4><ul><li><a href=\"/terms.html\">Terms</a></li><li><a href=\"/privacy.html\">Privacy</a></li><li><a href=\"/cookies.html\">Cookies</a></li><li><a href=\"/dpa.html\">Data processing</a></li><li><a href=\"/acceptable-use.html\">Acceptable use</a></li></ul></div>\n</div><div class=\"base\"><span>\u00a9 2026 <span data-name>{NAME}</span></span><a class=\"ok\" href=\"/status.html\"><i></i>All systems working</a></div></div></footer>".replaceAll('{NAME}', NAME)

type Who = 'planner' | 'coder' | 'tester' | 'reviewer'
const PEOPLE: Record<Who, string> = { planner: '#ffd0b5', coder: '#c9d6ff', tester: '#ffc7da', reviewer: '#d2f0e4' }
const SCRIPT: [Who, string][] = [
  ['planner', 'Split this into 3 parts: <code>upi.ts</code>, checkout order, tests.'],
  ['coder', 'Taking <code>upi.ts</code>. VPA looks like name@bank, validating that.'],
  ['tester', 'Writing cases for India, the US and returning users.'],
  ['coder', 'Checkout now sorts methods by shipping country.'],
  ['tester', 'Found one: an empty country hid UPI. Sent it back.'],
  ['coder', 'Fixed. Empty country falls back to cards first.'],
  ['tester', '48 passed, 0 failed.'],
  ['reviewer', 'Read all 9 files. One rename suggested, otherwise ready.'],
  ['planner', 'Done. Ready for your review.'],
]

export function Home() {
  const root = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    const el = root.current
    if (!el) return
    document.title = `${NAME}: your engineering team in the cloud`
    // The live team feed in the hero window.
    const feed = el.querySelector<HTMLElement>('#feed')
    const prog = el.querySelector<HTMLElement>('#prog')
    const t1 = el.querySelector<HTMLElement>('#t1')
    const timers: number[] = []
    const later = (f: () => void, ms: number) => timers.push(window.setTimeout(f, ms))
    const avatar = (who: Who) => `<span class="av" style="background:${PEOPLE[who]}">${who.charAt(0).toUpperCase()}</span>`
    const post = (who: Who, html: string) => {
      if (!feed) return
      feed.querySelector('.typing')?.parentElement?.parentElement?.remove()
      const p = document.createElement('div')
      p.className = 'post'
      p.innerHTML = `${avatar(who)}<div><div class="who"><b>@${who}</b><small>${new Date().toTimeString().slice(0, 5)}</small></div><p>${html}</p></div>`
      feed.append(p)
      while (feed.children.length > 7) feed.firstChild?.remove()
    }
    const typing = (who: Who) => {
      if (!feed) return
      const p = document.createElement('div')
      p.className = 'post'
      p.innerHTML = `${avatar(who)}<div><div class="who"><b>@${who}</b></div><div class="typing"><i></i><i></i><i></i></div></div>`
      feed.append(p)
    }
    let i = 0
    const tick = () => {
      const [who, html] = SCRIPT[i % SCRIPT.length] as [Who, string]
      post(who, html)
      if (prog) prog.style.width = (((i % SCRIPT.length) + 1) / SCRIPT.length) * 100 + '%'
      i++
      if (i % SCRIPT.length === 0) {
        later(() => {
          if (feed) feed.innerHTML = ''
          if (prog) prog.style.width = '0'
          tick()
        }, 3200)
        return
      }
      later(() => typing((SCRIPT[i % SCRIPT.length] as [Who, string])[0]), 700)
      later(tick, 2100)
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) SCRIPT.slice(0, 6).forEach(([w, h]) => post(w, h))
    else later(tick, 900)
    let mins = 12
    const clock = window.setInterval(() => {
      mins++
      if (t1) t1.textContent = mins + 'm'
    }, 9000)

    // Links to the app's own routes stay inside the app.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest('a')
      const href = a?.getAttribute('href')
      if (!a || !href || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
      if (href === '/login' || href === '/signup' || href === '/') {
        e.preventDefault()
        void navigate({ to: href })
      }
    }
    el.addEventListener('click', onClick)
    return () => {
      timers.forEach(clearTimeout)
      clearInterval(clock)
      el.removeEventListener('click', onClick)
    }
  }, [navigate])

  return <div ref={root} className="lch" dangerouslySetInnerHTML={{ __html: MARKUP }} />
}
