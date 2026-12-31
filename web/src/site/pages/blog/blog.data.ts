/** What a blog post is. The posts themselves come from the server; the Console writes them. */

// The topics live in their own small file: the blog list's search check
// needs them on every page load, and the posts can then load with the page.
import type { Topic } from './topics'
export { TOPICS, isTopic, topicOf, type Topic } from './topics'

/** A painted cover; each name is a background in blog.css (.cv-*). */
export type Cover = 'review' | 'team' | 'net' | 'task' | 'restore' | 'phone' | 'choice' | 'flaky' | 'button' | 'week' | 'api'

/** The small product detail drawn on a cover: lines of text, where `a` is green and `d` is red. */
export type MotifPart = string | { text: string; tone: 'a' | 'd' }
export type Motif = 'agents' | MotifPart[][]

export type Post = {
  slug: string
  topic: Topic
  title: string
  /** One or two sentences for the list. */
  summary: string
  /** The longer line under the title on the post page; empty: the summary. */
  dek: string
  minutes: number
  cover: Cover
  motif: Motif | null
  /** The article is part of the site's code, unless it was written anew in the Console. */
  inCode: boolean
  /** soon: listed while it is being written. Everyone but an admin sees only soon and live. */
  state: 'draft' | 'soon' | 'live'
  publishAt: string | null
  /** Markdown; only with the post itself, not in the list. */
  body?: string
}

export const COVERS: Cover[] = ['review', 'team', 'net', 'task', 'restore', 'phone', 'choice', 'flaky', 'button', 'week', 'api']

const at = (iso: string) => new Date(iso)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 19 Dec 2026 (three-letter months on every browser) */
export const shortDate = (iso: string) => {
  const d = at(iso)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}
/** 19 December 2026 */
export const longDate = (iso: string) => at(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
