/** Blog topics. Kept apart from the posts (blog.data.ts) so the router can check a
 * ?topic= search value without loading every post. */
export const TOPICS = [
  { id: 'engineering', label: 'Engineering', color: '#8fd6a8' },
  { id: 'product', label: 'Product', color: '#c3b2ff' },
  { id: 'field', label: 'Field notes', color: '#ff9fc0' },
  { id: 'company', label: 'Company', color: '#ffb894' },
] as const

export type Topic = (typeof TOPICS)[number]['id']

export const isTopic = (v: unknown): v is Topic => TOPICS.some((t) => t.id === v)
export const topicOf = (id: Topic) => TOPICS.find((t) => t.id === id) ?? TOPICS[0]
