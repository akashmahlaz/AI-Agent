import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { CouponsPage } from '@/app/console/coupons'

export const Route = createFileRoute('/_app/console/coupons')({
  head: () => ({ meta: [{ title: `Coupons · Console · ${NAME}` }] }),
  component: CouponsPage,
})
