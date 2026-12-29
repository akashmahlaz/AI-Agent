import { createFileRoute, redirect } from '@tanstack/react-router'
import { NotConnected } from '@/app/hosts/not-connected'
import { finishGitHub } from '@/lib/github'

// GitHub's answer lands here through the server; it is finished signed in.
// Next is GitHub's install page the first time, else where they started.
export const Route = createFileRoute('/connected/github')({
  beforeLoad: async () => {
    let next: string
    try {
      next = await finishGitHub(location.hash)
    } catch (e) {
      return { why: e instanceof Error ? e.message : 'GitHub could not be connected.' }
    }
    if (next.startsWith('https://')) {
      location.replace(next)
      // Nothing to show while the browser leaves.
      await new Promise(() => {})
    }
    throw redirect({ href: next, replace: true })
  },
  component: () => <NotConnected name="GitHub" why={Route.useRouteContext().why} />,
})
