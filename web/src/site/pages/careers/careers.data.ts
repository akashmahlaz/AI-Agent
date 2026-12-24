/** Words and data of the careers page. */

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

/** A block of people's time: kind, start hour, end hour, label. */
export type Block = { k: 'deep' | 'team' | 'off'; s: number; e: number; t: string }
/** A stretch of agent tasks running: crew colour, start, end, and whether it is the lower bar. */
export type Run = { k: 'c' | 't' | 'r' | 'p'; s: number; e: number; low?: boolean }

const b = (k: Block['k'], s: number, e: number, t: string): Block => ({ k, s, e, t })
const r = (k: Run['k'], s: number, e: number, low = false): Run => ({ k, s, e, low })

export const WEEK: { blocks: Block[]; runs: Run[] }[] = [
  { blocks: [b('deep', 10, 12.5, 'Focus'), b('team', 13.5, 14.5, 'Planning'), b('deep', 14.5, 18, 'Focus')], runs: [r('c', 17.5, 24), r('t', 19, 24)] },
  {
    blocks: [b('team', 10, 10.5, ''), b('deep', 10.5, 13, 'Review overnight work'), b('team', 14, 15, 'Pairing'), b('deep', 15, 18, 'Focus')],
    runs: [r('c', 0, 3.5), r('t', 0, 5), r('r', 18, 24), r('c', 17.5, 24, true)],
  },
  { blocks: [b('deep', 10, 18, 'No meetings. Deep work all day')], runs: [r('r', 0, 4), r('c', 0, 2.5, true), r('p', 18, 24), r('t', 20, 24, true)] },
  {
    blocks: [b('deep', 10, 13, 'Focus'), b('team', 14, 15, 'Design review'), b('deep', 15, 17.5, 'Focus')],
    runs: [r('p', 0, 1), r('t', 0, 6, true), r('c', 17, 24), r('r', 21, 24, true)],
  },
  {
    blocks: [b('deep', 10, 14, 'Focus'), b('team', 15, 16, 'Demos and write-ups'), b('off', 16.5, 20, 'Early finish')],
    runs: [r('c', 0, 4), r('r', 0, 3, true), r('t', 16, 22)],
  },
  { blocks: [b('off', 9, 20, 'Off. Really.')], runs: [] },
  { blocks: [b('off', 9, 20, 'Off')], runs: [] },
]

export const PERKS: { title: string; color: string; items: [string, string][] }[] = [
  {
    title: 'Health and rest',
    color: '#ffd9c7',
    items: [
      ['Health cover', 'For you and your dependants, paid in full.'],
      ['30 days off', 'Plus your local public holidays. We check that people take them.'],
      ['16 weeks parental leave', 'Fully paid, for every parent, however your family grows.'],
      ['Mental health support', 'Confidential sessions with a professional, no questions asked.'],
    ],
  },
  {
    title: 'Pay',
    color: '#cfdcff',
    items: [
      ['Clear salary bands', 'Shared with you before your first interview.'],
      ['Equity for everyone', 'Every employee owns part of what we build.'],
      ['Home office budget', 'A desk and chair you actually like, refreshed every few years.'],
      ['Paid on-call', 'Weekly rotation, extra pay, and a day off after your week.'],
    ],
  },
  {
    title: 'Growth',
    color: '#ffd1e2',
    items: [
      ['Learning budget', 'Books, courses and conferences, every year.'],
      ['Open source time', 'Time each month for the projects you depend on.'],
      ['Written career paths', "For people who manage and people who don't, with equal pay."],
      ['Real feedback', 'Twice a year, in writing, with time to talk it through.'],
    ],
  },
  {
    title: 'Together',
    color: '#d4f0de',
    items: [
      ['Your choice of laptop', 'Plus the monitor and keyboard you work best with.'],
      ['Co-working allowance', 'For days when home is too quiet.'],
      ['Team week', 'Once a year, the whole company in one place.'],
      ['Model usage covered', 'Generous agent usage on our own product, for work and side projects.'],
    ],
  },
]

export type Role = {
  id: string
  title: string
  team: 'Engineering' | 'Design' | 'Security' | 'Go-to-market'
  loc: string
  type: string
  about: string
  do: string[]
  bring: string[]
  nice: string[]
}

export const ROLES: Role[] = [
  {
    id: 'runtime',
    title: 'Senior Software Engineer, Sandbox Runtime',
    team: 'Engineering',
    loc: 'Remote · UTC−3 to UTC+5:30',
    type: 'Full time',
    about:
      'Every task runs in its own sealed workspace. You will make those workspaces start faster, survive restarts and stay locked down, at the scale of thousands of tasks at once.',
    do: [
      'Own the lifecycle of workspaces: create, snapshot, resume, destroy',
      'Tighten isolation: filesystem, process and network boundaries',
      'Cut cold-start time and make long tasks cheaper to run',
      'Write the runbooks and be part of the on-call rotation',
    ],
    bring: [
      'Years of systems programming, ideally in Rust or Go',
      'Hands-on experience with Linux isolation: namespaces, cgroups, seccomp or micro-VMs',
      'Care for observability and failure modes',
      'Clear writing about hard trade-offs',
    ],
    nice: ['You have run a multi-tenant compute platform in production'],
  },
  {
    id: 'web',
    title: 'Product Engineer, Web App',
    team: 'Engineering',
    loc: 'Remote · UTC to UTC+10',
    type: 'Full time',
    about: 'The app is where people steer agents, review changes and open pull requests. You will build the parts they touch every day, on desktop and phone.',
    do: [
      'Build features end to end, from idea to production',
      'Make live task threads fast, even with thousands of events',
      'Shape the review experience with design',
      'Keep the app accessible and keyboard friendly',
    ],
    bring: [
      'Deep experience with TypeScript and a modern UI framework',
      'Comfort with real-time data: WebSockets, streaming, optimistic updates',
      'An eye for detail and motion',
      'A habit of shipping small and often',
    ],
    nice: ['You have built developer tools or code review interfaces'],
  },
  {
    id: 'design',
    title: 'Senior Product Designer',
    team: 'Design',
    loc: 'Remote · UTC−5 to UTC+5:30',
    type: 'Full time',
    about: 'Working with agents is new. You will decide what it should feel like: how people brief a team, follow its work, and trust what comes back.',
    do: [
      'Design core flows across web and mobile',
      'Prototype in code or high-fidelity tools, and test with developers',
      'Grow our design system with engineering',
      'Write down the principles behind your decisions',
    ],
    bring: [
      'A portfolio of shipped product work for technical users',
      'Strong interaction and visual craft',
      'Comfort reading code and a diff',
      'Calm, clear critique',
    ],
    nice: ['Experience designing for real-time or collaborative software'],
  },
  {
    id: 'security',
    title: 'Security Engineer',
    team: 'Security',
    loc: 'Remote · 4 hours overlap with UTC',
    type: 'Full time',
    about: 'Customers trust us with their code. You will make sure that trust is earned in the design, not just in the policy documents.',
    do: [
      'Threat-model new features with the teams building them',
      'Run our responsible disclosure program and triage reports',
      'Harden the GitHub App, token handling and key storage',
      'Lead incident response drills',
    ],
    bring: [
      'Experience securing cloud infrastructure and web applications',
      'Working knowledge of sandboxing and secrets management',
      'The judgement to tell real risk from noise',
      'The ability to explain risk in plain words',
    ],
    nice: ['You have taken a company through an independent security audit'],
  },
  {
    id: 'advocate',
    title: 'Developer Advocate',
    team: 'Go-to-market',
    loc: 'Remote · any time zone',
    type: 'Full time',
    about: 'Developers learn from people they trust. You will show how real teams work with agents, honestly, including where it falls short.',
    do: [
      'Write guides, examples and talks grounded in real work',
      'Bring what you hear from developers back to the product team',
      'Improve the docs and getting-started experience',
      'Host workshops with engineering teams',
    ],
    bring: [
      'A background as a working software engineer',
      'A track record of writing or teaching that developers value',
      'Comfort on camera and on stage',
      'Honesty over hype',
    ],
    nice: ['You maintain or contribute to open source projects'],
  },
  {
    id: 'solutions',
    title: 'Solutions Engineer, Enterprise',
    team: 'Go-to-market',
    loc: 'Remote · UTC−8 to UTC−3',
    type: 'Full time',
    about: 'Larger teams bring security reviews, single sign-on and custom setups. You will help them get from first call to their first merged pull request.',
    do: [
      'Run technical evaluations with engineering leaders',
      'Answer security questionnaires with the security team',
      'Help customers set up SSO, repository access and model keys',
      'Turn repeated questions into better docs and features',
    ],
    bring: [
      'Experience in a customer-facing technical role',
      'Hands-on knowledge of Git workflows and CI',
      'Patience and structure in complex conversations',
      'Willingness to travel a few times a year',
    ],
    nice: ['You have worked as a software engineer before'],
  },
]

export const APPLY_STEPS: [string, string][] = [
  ['Send a short note', "Tell us what you'd like to work on and link to something you've made. No cover letter needed."],
  ['Intro call, 30 minutes', "A conversation with the hiring manager about the role, the team and what you're looking for."],
  ['Paid work sample', "A realistic task, about the size of a day's real work, done on your own time. We pay for it, whatever the outcome."],
  ['Meet the team, then decide', "Two conversations with future teammates. You'll hear back within two weeks of your first call."],
]
