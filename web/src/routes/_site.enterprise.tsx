import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { EnterprisePage } from '@/site/pages/enterprise/enterprise-page'

export const Route = createFileRoute('/_site/enterprise')({
  head: () => ({
    meta: [
      { title: `Enterprise: agents at scale, on your terms · ${NAME}` },
      {
        name: 'description',
        content:
          'For engineering leaders: give every team agents while keeping control of code, keys, data region and access. Single sign-on, SCIM, audit log, data residency and policy controls.',
      },
    ],
  }),
  component: EnterprisePage,
})
