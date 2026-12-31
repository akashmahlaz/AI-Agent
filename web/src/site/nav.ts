/** The public site's navigation, used by the header and the footer. */
export const MENU = [
  { to: '/product', label: 'Product' },
  { to: '/terminal', label: 'Terminal' },
  { to: '/enterprise', label: 'Enterprise' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/customers', label: 'Customers' },
  { to: '/docs', label: 'Docs' },
  { to: '/blog', label: 'Blog' },
] as const

export const FOOTER = [
  { title: 'Product', links: [['/product', 'Overview'], ['/terminal', 'Terminal'], ['/pricing', 'Pricing'], ['/enterprise', 'Enterprise'], ['/changelog', 'Changelog'], ['/download', 'Download']] },
  { title: 'Resources', links: [['/docs', 'Docs'], ['/blog', 'Blog'], ['/customers', 'Customers'], ['/status', 'Status']] },
  { title: 'Company', links: [['/about', 'About'], ['/careers', 'Careers'], ['/contact', 'Contact'], ['/security', 'Security']] },
  { title: 'Legal', links: [['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/cookies', 'Cookies'], ['/dpa', 'Data processing'], ['/acceptable-use', 'Acceptable use']] },
] as const
