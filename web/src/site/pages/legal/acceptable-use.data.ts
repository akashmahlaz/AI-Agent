import type { LegalDoc } from './legal.types'

/** Acceptable Use Policy: the words of the document, rendered by LegalPage. */
export const acceptableUse: LegalDoc = {
  key: 'acceptable-use',
  noun: 'policy',
  lead: ["Agents are powerful. This policy sets out how to use them well, and the few things we don't allow."],
  short: [
    ['Build almost anything legal: products, tools, research, open source and more.'],
    ['Only connect repositories you have the right to work on.'],
    ["Don't use agents to build malware, attack systems, or harm people."],
    ["Don't try to break out of a workspace. If you find a way, report it and we'll thank you."],
    ["We'll usually warn you before acting, unless there's serious risk."],
  ],
  sections: [
    {
      id: 'purpose',
      title: 'Why this policy exists',
      blocks: [
        {
          p: [
            'This policy is part of our ',
            { to: '/terms', t: ['Terms of Service'] },
            '. It protects you, other users, and the people affected by the software you build. It applies to everyone who uses the service, including everyone in your organization and every agent you start, since agents act on your behalf.',
          ],
        },
      ],
    },
    {
      id: 'welcome',
      title: 'What we welcome',
      blocks: [
        { p: ['Use the service for the full range of real engineering work. For example:'] },
        {
          ul: [
            ['building and maintaining products, internal tools and libraries'],
            ['fixing bugs, refactoring, upgrading dependencies and writing tests'],
            ['contributing to open source projects you are allowed to work on'],
            ['security work on systems you own or are authorized to test, such as fixing vulnerabilities and writing defensive tooling'],
            ['learning, teaching and research'],
          ],
        },
      ],
    },
    {
      id: 'rights',
      title: 'Code you have the right to use',
      blocks: [
        {
          p: [
            "Connect only repositories that you own or are authorized to work on, and use the service in line with the licences and agreements that apply to that code. Don't use the service to copy, strip licences from, or otherwise infringe someone else's code or intellectual property.",
          ],
        },
      ],
    },
    {
      id: 'not-allowed',
      title: "What isn't allowed",
      blocks: [
        { p: ["Don't use the service, or ask agents, to:"] },
        {
          ul: [
            ['create, test or distribute malware, ransomware, or code designed to damage, disrupt or gain unauthorized access to systems'],
            ["attack, scan or probe systems you don't own or have permission to test"],
            ['collect credentials, personal data or other information without authorization'],
            ['build tools for stalking, harassment, or covert surveillance of people'],
            ['send spam or run fraud, phishing or impersonation schemes'],
            ['generate or distribute content that sexually exploits children, which we report to the relevant authorities'],
            [
              'make fully automated decisions with legal or similarly serious effects on people, such as in hiring, credit or housing, without meaningful human review',
            ],
            ['break the law, or help others break it'],
          ],
        },
      ],
    },
    {
      id: 'platform',
      title: 'Respecting the platform',
      blocks: [
        { p: ["Don't:"] },
        {
          ul: [
            [
              "try to escape a workspace, use one to attack, scan or send unwanted traffic to other systems, or access another task's or customer's data, except under our responsible disclosure policy",
            ],
            ['interfere with or overload the service, including by deliberately running workloads designed to exhaust shared resources'],
            ['get around usage limits, plan restrictions or security controls, or create accounts to avoid them'],
            ['resell, sublicense or provide the service to others as a hosted product without our written agreement'],
            ['scrape the service, or use it to build a competing product by copying its features or interface'],
            ['share your account, or let others use your keys or seats outside your organization'],
          ],
        },
      ],
    },
    {
      id: 'research',
      title: 'Security research',
      blocks: [
        {
          p: [
            'We welcome good-faith security research. If you find a vulnerability, follow our ',
            { to: '/security', hash: 'disclosure', t: ['responsible disclosure policy'] },
            ". Research done under that policy is not a breach of this policy, and we won't take legal action against you for it.",
          ],
        },
      ],
    },
    {
      id: 'limits',
      title: 'Fair use of resources',
      blocks: [
        {
          p: [
            'Plans include limits on things like concurrent tasks, workspace run time and storage, shown on our ',
            { to: '/pricing', t: ['pricing page'] },
            ". If your use regularly goes far beyond what's typical for your plan, we'll contact you to find a plan that fits before taking any other step.",
          ],
        },
      ],
    },
    {
      id: 'providers',
      title: 'Model provider policies',
      blocks: [
        {
          p: [
            "When agents use a model, through your key or as part of your plan, its provider's usage policies also apply. You are responsible for following them. If they are stricter than this policy on a point, follow theirs.",
          ],
        },
      ],
    },
    {
      id: 'report',
      title: 'Reporting misuse',
      blocks: [
        {
          p: [
            'If you see the service being used in a way that breaks this policy, tell us through our ',
            { to: '/contact', hash: 'support', t: ['contact page'] },
            '. Choose Support, then "Security report" for anything urgent. We review every report and keep your identity confidential where we can.',
          ],
        },
      ],
    },
    {
      id: 'enforcement',
      title: 'What happens if this policy is broken',
      blocks: [
        {
          p: [
            'We may investigate suspected violations. Depending on how serious it is, we may warn you, remove content, pause tasks, restrict features, or suspend or close the account. We usually warn you first and give you a chance to fix things. We act immediately when there is a serious risk to people, to the service, or to other users, or when the law requires it.',
          ],
        },
        { p: ['If you think we made a mistake, reply to our notice and a person will review it.'] },
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [{ p: ['We may update this policy as the service and the risks change. We will tell you about material changes before they take effect.'] }],
    },
  ],
}
