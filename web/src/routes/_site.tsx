import { createFileRoute, Outlet } from '@tanstack/react-router'
import { SiteFooter } from '@/site/site-footer'
import { SiteHeader } from '@/site/site-header'
import '@/site/site.css'

/** Layout for the public site: shared header and footer around each page. */
export const Route = createFileRoute('/_site')({
  component: () => (
    <div className="site">
      <SiteHeader />
      <Outlet />
      <SiteFooter />
    </div>
  ),
})
