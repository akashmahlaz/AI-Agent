/** Blog posts, newest first. The blog index and the post pages both read this list. */

export const TOPICS = [
  { id: 'engineering', label: 'Engineering', color: '#8fd6a8' },
  { id: 'product', label: 'Product', color: '#c3b2ff' },
  { id: 'field', label: 'Field notes', color: '#ff9fc0' },
  { id: 'company', label: 'Company', color: '#ffb894' },
] as const

export type Topic = (typeof TOPICS)[number]['id']

export const isTopic = (v: unknown): v is Topic => TOPICS.some((t) => t.id === v)
export const topicOf = (id: Topic) => TOPICS.find((t) => t.id === id) ?? TOPICS[0]

/** A painted cover; each name is a background in blog.css (.cv-*). */
export type Cover = 'review' | 'team' | 'net' | 'task' | 'restore' | 'phone' | 'choice' | 'flaky' | 'button' | 'week' | 'api'

/** The small product detail drawn on a cover: lines of text, where `a` is green and `d` is red. */
export type MotifPart = string | { text: string; tone: 'a' | 'd' }
export type Motif = 'agents' | MotifPart[][]

export type Post = {
  slug: string
  /** ISO date, YYYY-MM-DD. */
  date: string
  topic: Topic
  title: string
  /** One or two sentences for the list. */
  summary: string
  /** The longer standfirst under the title on the post page. */
  dek?: string
  minutes: number
  cover: Cover
  motif: Motif
  /** A composite example, marked as such. */
  example?: boolean
  /** The post has its full article; the others show a "being written" page. */
  full?: boolean
}

export const POSTS: Post[] = [
  {
    slug: 'why-we-gave-our-agents-a-reviewer',
    date: '2026-12-19',
    topic: 'engineering',
    title: 'Why we gave our agents a reviewer',
    summary: 'A single agent checking its own work kept approving its own mistakes. Here is what changed when a second agent read every line.',
    dek: 'A single agent checking its own work kept approving its own mistakes. Adding a second pair of eyes sounded like overhead. It turned out to be the change that made everything else trustworthy.',
    minutes: 11,
    cover: 'review',
    motif: [[{ text: '+ round once', tone: 'a' }], [{ text: '- round each line', tone: 'd' }]],
    full: true,
  },
  {
    slug: 'writing-tasks-your-agents-can-actually-finish',
    date: '2026-12-10',
    topic: 'field',
    title: 'Writing tasks your agents can actually finish',
    summary: 'The problem, the finish line and the edges. Three things that turn a vague request into a pull request you can merge.',
    minutes: 7,
    cover: 'task',
    motif: [['“Fix it properly,'], ['and prove it.”']],
  },
  {
    slug: 'steering-from-your-phone',
    date: '2026-12-05',
    topic: 'product',
    title: 'Steering from your phone without breaking your flow',
    summary: 'Why a reply from the lock screen beats an app you have to open, and the three decisions agents should never make without you.',
    minutes: 6,
    cover: 'phone',
    motif: [['9:41 · Planner needs you'], ['↳ Yes, keep cards first']],
  },
  {
    slug: 'a-workspace-with-no-network',
    date: '2026-11-25',
    topic: 'engineering',
    title: 'A workspace with no network, and why we kept it that way',
    summary: 'Every few weeks someone asks us to open the network “just for package installs.” This is the longer answer to why we keep saying no.',
    minutes: 9,
    cover: 'net',
    motif: [['network: none'], ['reach: this repo only']],
  },
  {
    slug: 'how-a-workspace-comes-back-in-nine-seconds',
    date: '2026-11-21',
    topic: 'engineering',
    title: 'How a workspace comes back in nine seconds',
    summary: 'Continuous snapshots, cached dependency layers, and the small trick that lets an agent finish the sentence it was writing.',
    minutes: 10,
    cover: 'restore',
    motif: [['11:34 host restart'], ['restored in 9 s ✓']],
  },
  {
    slug: 'auto-fast-deep',
    date: '2026-11-07',
    topic: 'product',
    title: 'Auto, Fast, Deep: naming how work should feel',
    summary: 'Model names change every few months. What you want from a task does not. Why our picker asks the second question instead of the first.',
    minutes: 5,
    cover: 'choice',
    motif: [['[ Auto ]  Fast   Deep']],
  },
  {
    slug: 'a-team-not-a-bot',
    date: '2026-10-28',
    topic: 'product',
    title: 'A team, not a bot',
    summary: 'The reasoning behind 2.0: four roles, one workspace, and a thread where you can watch them disagree before they agree.',
    minutes: 8,
    cover: 'team',
    motif: 'agents',
  },
  {
    slug: 'an-example-teams-first-week',
    date: '2026-10-16',
    topic: 'field',
    title: "An example team's first week, from backlog to merged work",
    summary: 'A composite of what we see when a small product team starts: which tasks they hand over first, which they take back, and what they change by Friday.',
    minutes: 8,
    cover: 'week',
    motif: [['week 1 · 6 PRs merged'], ['2 sent back, 1 closed']],
    example: true,
  },
  {
    slug: 'three-weeks-of-the-tasks-api-preview',
    date: '2026-09-30',
    topic: 'engineering',
    title: 'What three weeks of the Tasks API preview taught us',
    summary: "The calls people made that we expected, the ones we didn't, and why the events stream is now the most important endpoint.",
    minutes: 7,
    cover: 'api',
    motif: [['POST /v1/tasks'], ['→ 201 task_8f2k1q']],
  },
  {
    slug: 'nothing-ships-until-you-press-the-button',
    date: '2026-09-15',
    topic: 'company',
    title: 'Nothing ships until you press the button',
    summary: 'The one rule we will not bend: agents prepare the work, a person decides whether it reaches the repository. Why, and what it costs us.',
    minutes: 4,
    cover: 'button',
    motif: [['[ Open pull request ]']],
  },
  {
    slug: 'hunting-flaky-tests-on-purpose',
    date: '2026-08-24',
    topic: 'engineering',
    title: 'One failure in fifty: hunting flaky tests on purpose',
    summary: 'How the Tester decides how many times to run a test, and why “it passed” is the least interesting thing a test can tell you.',
    minutes: 9,
    cover: 'flaky',
    motif: [['× 200 runs'], [{ text: '3 failed', tone: 'd' }, ' → ', { text: '0 failed', tone: 'a' }]],
  },
]

export const findPost = (slug: string) => POSTS.find((p) => p.slug === slug)

const at = (iso: string) => new Date(`${iso}T00:00:00Z`)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 19 Dec 2026 (three-letter months on every browser) */
export const shortDate = (iso: string) => {
  const d = at(iso)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}
/** 19 December 2026 */
export const longDate = (iso: string) => at(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
