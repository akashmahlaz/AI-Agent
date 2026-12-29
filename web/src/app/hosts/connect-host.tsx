// Connecting a host is the same everywhere: the Publish button, a project,
// Integrations and the agent's card in the chat all open this.
import { Suspense, lazy, useState } from 'react'
import type { CustomHost, Host, HostId } from './data'

const HostDialog = lazy(() => import('./host-dialog'))
const CustomHostDialog = lazy(() => import('./custom-host-dialog'))

export function ConnectHost({ host, custom, existing, hosts, onClose, onDone }: {
  /** Goes straight to this one; without it they choose. */
  host?: HostId
  /** Starts with a host of their own. */
  custom?: boolean
  existing?: CustomHost
  hosts: Host[]
  onClose: () => void
  onDone: (message: string) => void
}) {
  const [own, setOwn] = useState(!!custom)
  return (
    <Suspense fallback={null}>
      {own ? <CustomHostDialog existing={existing} onClose={onClose} onDone={onDone} /> : <HostDialog host={host} hosts={hosts} onClose={onClose} onDone={onDone} onCustom={() => setOwn(true)} />}
    </Suspense>
  )
}
