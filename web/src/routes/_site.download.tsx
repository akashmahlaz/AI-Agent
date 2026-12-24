import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { DownloadPage } from '@/site/pages/download/download-page'

export const Route = createFileRoute('/_site/download')({
  head: () => ({
    meta: [
      { title: `Download: Mac and phone apps · ${NAME}` },
      {
        name: 'description',
        content: "The Mac app and the phone apps are on their way. Join the waitlist to hear the day they're ready. Everything already works in the browser.",
      },
    ],
  }),
  component: DownloadPage,
})
