// lovecode shared header, footer and small behaviours. The product name lives here only.
const NAME = 'lovecode'
;(() => {
  const here = location.pathname || '/'
  const menu = [['/product.html', 'Product'], ['/enterprise.html', 'Enterprise'], ['/pricing.html', 'Pricing'], ['/customers.html', 'Customers'], ['/docs.html', 'Docs'], ['/blog.html', 'Blog']]
  const mlink = ([h, t]) => `<a href="${h}"${h === here ? ' aria-current="page"' : ''}>${t}</a>`
  const head = document.querySelector('[data-site-header]')
  if (head) {
    head.classList.add('site-header')
    head.innerHTML = `<div class="wrap"><nav class="site-nav" aria-label="Main">
      <a class="logo" href="/"><i aria-hidden="true"></i><span data-name></span></a>
      <div class="menu">${menu.map(mlink).join('')}</div>
      <div class="right"><a class="btn ghost" href="/login">Log in</a><a class="btn" href="/signup">Start building</a>
      <button class="burger" aria-label="Open menu" aria-expanded="false"><svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2.5 5h11M2.5 11h11"/></svg></button></div>
    </nav></div><div class="mobile-menu">${menu.map(mlink).join('')}<a href="/login">Log in</a></div>`
    const b = head.querySelector('.burger'), m = head.querySelector('.mobile-menu')
    b.onclick = () => { const o = m.classList.toggle('open'); b.setAttribute('aria-expanded', o) }
  }
  const foot = document.querySelector('[data-site-footer]')
  if (foot) {
    foot.classList.add('site-footer')
    const col = (t, l) => `<div><h4>${t}</h4><ul>${l.map(([h, x]) => `<li><a href="${h}">${x}</a></li>`).join('')}</ul></div>`
    foot.innerHTML = `<div class="wrap"><div class="cols">
      <div><a class="logo" href="/"><i aria-hidden="true"></i><span data-name></span></a><p style="margin-top:14px;max-width:26ch">Your engineering team, in the cloud.</p></div>
      ${col('Product', [['/product.html', 'Overview'], ['/pricing.html', 'Pricing'], ['/enterprise.html', 'Enterprise'], ['/changelog.html', 'Changelog'], ['/download.html', 'Download']])}
      ${col('Resources', [['/docs.html', 'Docs'], ['/blog.html', 'Blog'], ['/customers.html', 'Customers'], ['/status.html', 'Status']])}
      ${col('Company', [['/about.html', 'About'], ['/careers.html', 'Careers'], ['/contact.html', 'Contact'], ['/security.html', 'Security']])}
      ${col('Legal', [['/terms.html', 'Terms'], ['/privacy.html', 'Privacy'], ['/cookies.html', 'Cookies'], ['/dpa.html', 'Data processing'], ['/acceptable-use.html', 'Acceptable use']])}
    </div><div class="base"><span>© 2026 <span data-name></span></span><a class="ok" href="/status.html"><i></i>All systems working</a></div></div>`
  }
  document.querySelectorAll('[data-name]').forEach(e => e.textContent = NAME)
  document.title = document.title.replace(/\{NAME\}/g, NAME)
  // fade-in on scroll for elements with .reveal
  const io = 'IntersectionObserver' in window && new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { rootMargin: '0px 0px -10% 0px' })
  document.querySelectorAll('.reveal').forEach(el => io ? io.observe(el) : el.classList.add('in'))
})()
