import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { TerminalPage } from '@/site/pages/terminal/terminal-page'

export const Route = createFileRoute('/_site/terminal')({
  head: () => ({
    meta: [
      { title: `love: ${NAME} in your terminal` },
      {
        name: 'description',
        content: 'love is the coding agent for your terminal. Type it in any project, say what you want, and it reads, changes and tests your code until it’s done.',
      },
    ],
  }),
  component: TerminalPage,
})
