import { createFileRoute, redirect } from '@tanstack/react-router'
import { AlreadyConnected, NotConnected } from '@/app/hosts/not-connected'
import { finishGitHub, type GitHubEnd } from '@/lib/github'

// GitHub's answer lands here through the server; it is finished signed in.
// Next is GitHub's install page the first time, else where they started. Who
// wanted one more account and came back with the same one is told so.
export const Route = createFileRoute('/connected/github')({
  beforeLoad: async (): Promise<{ why?: string; end?: GitHubEnd }> => {
    let end: GitHubEnd
    try {
      end = await finishGitHub(location.hash)
    } catch (e) {
      return { why: e instanceof Error ? e.message : 'GitHub could not be connected.' }
    }
    if (end.already) return { end }
    if (end.next.startsWith('https://')) {
      location.replace(end.next)
      // Nothing to show while the browser leaves.
      await new Promise(() => {})
    }
    throw redirect({ href: end.next, replace: true })
  },
  component: Ended,
})

function Ended() {
  const { why, end } = Route.useRouteContext()
  return end ? <AlreadyConnected name="GitHub" accounts={end.already!} back={end.next} more={end.install!} /> : <NotConnected name="GitHub" why={why ?? ''} />
}
