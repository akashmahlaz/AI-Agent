import { createFileRoute } from '@tanstack/react-router'
import { Chat } from '@/app/chat'

export const Route = createFileRoute('/_app/chat/')({
  component: () => <Chat />,
})
