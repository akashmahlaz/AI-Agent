import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { MobilePage } from '@/app/gallery/mobile/mobile-page'

// /mobile: the phone app storyboard, seven working phone screens in frames.
export const Route = createFileRoute('/_app/mobile')({
  head: () => ({ meta: [{ title: `${NAME}: phone app` }] }),
  component: MobilePage,
})
