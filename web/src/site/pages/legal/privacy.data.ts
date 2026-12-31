import { N, type LegalDoc } from './legal.types'

/** Privacy Policy: the words of the document, rendered by LegalPage. */
export const privacy: LegalDoc = {
  key: 'privacy',
  noun: 'policy',
  lead: ['What personal data we collect, why we use it, how long we keep it, and the choices you have.'],
  short: [
    ['We collect what we need to run your account and your tasks, and nothing more.'],
    ['We never sell your personal data, and we never train models on your code.'],
    ['Your code goes only to the provider of the model you choose, and only as a task needs.'],
    ['Workspaces are deleted 7 days after a task closes. Closing your account deletes your data within 30 days.'],
    ['You can access, correct, export or delete your data at any time.'],
  ],
  sections: [
    {
      id: 'about',
      title: 'About this policy',
      blocks: [
        {
          p: [
            'This policy explains how ',
            N,
            ' ("we", "us") collects and uses personal data when you visit our websites, use our apps and agents, or contact us.',
          ],
        },
        {
          p: [
            'For account, billing and website data, we are the controller. When your organization uses the service and its repositories contain personal data, your organization is usually the controller and we process that data on its behalf under our ',
            { to: '/dpa', t: ['Data Processing Agreement'] },
            '.',
          ],
        },
      ],
    },
    {
      id: 'collect',
      title: 'What we collect',
      blocks: [
        { h3: 'Information you give us' },
        {
          ul: [
            [{ b: ['Account details'] }, ': your name, email address, organization and role.'],
            [{ b: ['Task content'] }, ': the instructions you write, comments you leave, and files you attach.'],
            [{ b: ['Model keys'] }, ': API keys you add for model providers. We store these encrypted and can never show them again once saved.'],
            [
              { b: ['Billing details'] },
              ': billing name, address and tax details, and what you paid and when. Payments are handled by PayPal; we never see your card or bank details.',
            ],
            [{ b: ['Messages'] }, ': what you send us through support, sales or press forms, and job applications.'],
          ],
        },
        { h3: 'Information from GitHub' },
        {
          ul: [
            [
              'When you connect GitHub, we receive your GitHub username, profile picture, and the list of repositories and branches you allow our GitHub App to access.',
            ],
            [
              "When you run a task, we copy the chosen branch into that task's isolated workspace. Repository content may include personal data, such as commit author names and emails.",
            ],
          ],
        },
        { h3: 'Information collected automatically' },
        {
          ul: [
            [{ b: ['Usage data'] }, ': which features you use, task counts, run times and errors, so we can keep the service reliable.'],
            [{ b: ['Device data'] }, ': browser type, operating system, IP address and approximate location derived from it.'],
            [{ b: ['Cookies'] }, ': as described in our ', { to: '/cookies', t: ['Cookie Policy'] }, '.'],
          ],
        },
      ],
    },
    {
      id: 'use',
      title: 'How we use it',
      blocks: [
        {
          ul: [
            ['To provide the service: create workspaces, run agents, show you their work and open pull requests when you ask.'],
            ['To keep the service secure: detect abuse, prevent fraud and investigate incidents.'],
            ['To support you and reply to your messages.'],
            ['To bill you and keep accounting records.'],
            ['To improve the service using aggregated usage data. We do not read your code or task threads to do this.'],
            [
              'To send service messages, such as security notices and changes to our terms. Product news is sent only if you opt in, and you can unsubscribe at any time.',
            ],
            ['To meet legal obligations.'],
          ],
        },
      ],
    },
    {
      id: 'bases',
      title: 'Legal bases',
      blocks: [
        { p: ['If you are in the European Economic Area, the United Kingdom or Switzerland, we rely on these legal bases:'] },
        {
          table: {
            head: ['Purpose', 'Legal basis'],
            rows: [
              [['Providing the service and support'], ['Performance of our contract with you']],
              [['Security, fraud prevention and service improvement'], ['Our legitimate interests in a safe, reliable service']],
              [['Billing and record keeping'], ['Legal obligation and contract']],
              [['Optional analytics cookies and product news'], ['Your consent, which you can withdraw at any time']],
              [['Considering job applications'], ['Steps taken at your request before a contract, and legitimate interests']],
            ],
          },
        },
      ],
    },
    {
      id: 'training',
      title: 'Your code is not used for training',
      blocks: [
        {
          p: [
            "We do not use your repositories, task threads, diffs or other content to train any machine learning model, and our subprocessors are not permitted to do so. When you use your own key, the model provider receives your content under your own agreement with it. When you use a model included in your plan, it receives your content through our account with it. Check each provider's terms to understand how they handle your data.",
          ],
        },
      ],
    },
    {
      id: 'sharing',
      title: 'Who we share it with',
      blocks: [
        { p: ['We share personal data only in these situations:'] },
        {
          ul: [
            [{ b: ['Model providers you choose'] }, ', when a task sends them content, using your key or, for the models included in your plan, ours.'],
            [
              { b: ['Subprocessors'] },
              ' who help us run the service, such as cloud hosting, email delivery, payment processing and customer support tools. They act on our instructions and under written agreements. A list is available on request through our ',
              { to: '/security', hash: 'policies', t: ['trust center'] },
              '.',
            ],
            [{ b: ['GitHub'] }, ', when you ask us to open a pull request.'],
            [{ b: ['Authorities'] }, ', when the law requires it. We review each request and push back on those that are overly broad.'],
            [
              { b: ['A buyer or successor'] },
              ', if we are involved in a merger or acquisition. We will tell you before your data becomes subject to a different policy.',
            ],
          ],
        },
        { p: [{ b: ['We do not sell your personal data'] }, ', and we do not share it for cross-context behavioural advertising.'] },
      ],
    },
    {
      id: 'transfers',
      title: 'International transfers',
      blocks: [
        {
          p: [
            "We and our subprocessors may process data in countries other than yours. When we transfer personal data out of the EEA, the UK or Switzerland, we use safeguards such as the European Commission's Standard Contractual Clauses and the UK International Data Transfer Addendum. Enterprise customers can choose the region where workspaces run.",
          ],
        },
      ],
    },
    {
      id: 'retention',
      title: 'How long we keep it',
      blocks: [
        {
          table: {
            head: ['Data', 'Retention'],
            rows: [
              [['Workspace disk and files'], ['7 days after the task closes, or immediately when you delete the task']],
              [['Task threads and diffs'], ['While your account is open, unless you delete them sooner']],
              [['Model keys'], ['Until you remove them']],
              [['Operational logs'], ['30 days']],
              [['Encrypted backups'], ['35 days, rolling']],
              [['Account data after closing your account'], ['Deleted within 30 days']],
              [['Billing records'], ['As long as tax law requires, usually up to 10 years']],
              [['Job applications'], ['12 months, unless you ask us to keep them longer or delete them sooner']],
            ],
          },
        },
      ],
    },
    {
      id: 'security',
      title: 'How we protect it',
      blocks: [
        {
          p: [
            'Each task runs in its own isolated workspace. It can reach the public internet, for example to install packages, but not our internal network or other workspaces, and your GitHub token and model keys never enter it. Data is encrypted in transit and at rest, and our team cannot read your code or task threads unless you share a task with support. Read more on our ',
            { to: '/security', t: ['security page'] },
            '.',
          ],
        },
        { p: ['If a breach affects your personal data, we will tell you and the relevant authorities as the law requires.'] },
      ],
    },
    {
      id: 'rights',
      title: 'Your rights',
      blocks: [
        { p: ['Depending on where you live, you may have the right to:'] },
        {
          ul: [
            ['access the personal data we hold about you and get a copy'],
            ['correct data that is wrong or incomplete'],
            ['delete your data'],
            ['export your data in a portable format'],
            ['object to, or ask us to restrict, certain processing'],
            ['withdraw consent at any time, without affecting earlier processing'],
            ['complain to your local data protection authority'],
          ],
        },
        {
          p: [
            'You can do most of this in your account settings. For anything else, contact us through our ',
            { to: '/contact', hash: 'support', t: ['contact page'] },
            '. We reply within 30 days and will not treat you differently for using your rights.',
          ],
        },
        {
          p: [
            'If you live in a US state with a consumer privacy law, such as California, you have the rights described above. We do not sell or share personal information as those laws define it, and we do not use sensitive personal information to infer characteristics about you.',
          ],
        },
        { p: ['If your data is in a repository your organization controls, we may refer your request to that organization.'] },
      ],
    },
    {
      id: 'cookies',
      title: 'Cookies',
      blocks: [
        {
          p: [
            'We use a small number of cookies to keep you signed in and to remember your preferences. Analytics cookies are used only with your consent. See our ',
            { to: '/cookies', t: ['Cookie Policy'] },
            ' for the full list and your choices.',
          ],
        },
      ],
    },
    {
      id: 'children',
      title: 'Children',
      blocks: [
        {
          p: [
            'The service is not meant for anyone under 16, and we do not knowingly collect their personal data. If you believe a child has given us personal data, please contact us and we will delete it.',
          ],
        },
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        {
          p: [
            'We may update this policy. If a change is material, we will tell you by email or in the app before it takes effect. The date at the top of this page shows when it last changed.',
          ],
        },
      ],
    },
    {
      id: 'contact',
      title: 'Contact',
      blocks: [
        {
          p: [
            'Questions or requests about privacy can be sent through our ',
            { to: '/contact', hash: 'support', t: ['contact page'] },
            '. Choose Support, then the topic "Account and sign-in". If you are in the EEA or UK, you can also ask us for the contact details of our representative there.',
          ],
        },
      ],
    },
  ],
}
