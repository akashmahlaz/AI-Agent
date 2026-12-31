import type { FileRoutesByTo } from '@/routeTree.gen'

/** A real page of the app, with the words people might type when looking for it. */
export type KnownPage = { to: keyof FileRoutesByTo; params?: { slug: string }; href: string; label: string; keys: string }

const page = (to: keyof FileRoutesByTo, label: string, keys: string): KnownPage => ({ to, href: to, label, keys })

/** Every page the not-found page can point to. `to` is checked against the app's routes. */
export const PAGES: KnownPage[] = [
  page('/', 'Home', 'home start landing'),
  page('/product', 'Product', 'product features agents overview'),
  page('/pricing', 'Pricing', 'pricing plans cost price billing'),
  page('/enterprise', 'Enterprise', 'enterprise sso security teams'),
  page('/customers', 'Customers', 'customers stories examples'),
  page('/download', 'Download', 'download mac app phone'),
  page('/docs', 'Docs', 'docs documentation quickstart api reference guide help'),
  page('/changelog', 'Changelog', 'changelog releases updates new'),
  page('/blog', 'Blog', 'blog posts articles'),
  {
    to: '/blog/$slug',
    params: { slug: 'why-we-gave-our-agents-a-reviewer' },
    href: '/blog/why-we-gave-our-agents-a-reviewer',
    label: 'What a second reader catches',
    keys: 'reviewer review post',
  },
  page('/status', 'System status', 'status uptime incidents outage down'),
  page('/about', 'About', 'about company team'),
  page('/careers', 'Careers', 'careers jobs hiring work'),
  page('/contact', 'Contact', 'contact support help sales email'),
  page('/security', 'Security', 'security trust compliance'),
  page('/terms', 'Terms', 'terms service legal'),
  page('/privacy', 'Privacy', 'privacy policy data gdpr'),
  page('/cookies', 'Cookies', 'cookies'),
  page('/dpa', 'Data processing', 'dpa data processing agreement'),
  page('/acceptable-use', 'Acceptable use', 'acceptable use policy rules'),
  page('/signup', 'Sign up', 'signup register create account start'),
  page('/login', 'Log in', 'login signin sign in'),
  page('/forgot', 'Reset password', 'forgot password reset'),
  page('/settings', 'Settings', 'settings providers keys api tokens'),
  page('/chat', 'The app', 'app tasks main window chat'),
  page('/terminal', 'Terminal', 'terminal love cli command line install shell'),
]

export const HOME = PAGES[0]!
export const DOCS = PAGES[6]!
export const STATUS = PAGES[10]!
export const CONTACT = PAGES[13]!

/** How far apart two words are (edit distance). */
function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0]![j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length]![b.length]!
}

/** Up to three real pages closest to what someone typed or asked for. */
export function rank(query: string): KnownPage[] {
  const q = query.toLowerCase().replace(/\.html?$/, '').replace(/[^a-z0-9 -]/g, ' ').trim()
  if (!q) return []
  return PAGES.map((p) => {
    const slug = p.href.split('/').pop() ?? ''
    const words = `${p.keys} ${slug} ${p.label.toLowerCase()}`.split(/\s+/).filter(Boolean)
    let s = Math.min(...words.map((w) => distance(q, w) / Math.max(q.length, w.length)))
    if (words.some((w) => w.startsWith(q) || (q.startsWith(w) && w.length > 3))) s -= 0.4
    return [s, p] as const
  })
    .sort((a, b) => a[0] - b[0])
    .filter((x) => x[0] < (q.length <= 3 ? 0.2 : 0.5))
    .slice(0, 3)
    .map((x) => x[1])
}
