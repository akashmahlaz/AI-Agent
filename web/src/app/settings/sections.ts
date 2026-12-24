// The settings sections, kept apart from the page's sample data so the
// route's search check stays small.
export const SECTIONS = ['account', 'notifications', 'instructions', 'memory', 'team', 'providers', 'github', 'keys', 'billing', 'usage', 'danger'] as const
export type SectionId = (typeof SECTIONS)[number]

export const SECTION_NAMES: Record<SectionId, string> = {
  account: 'Account',
  notifications: 'Notifications',
  instructions: 'Instructions',
  memory: 'Memory',
  team: 'Team and members',
  providers: 'Model providers',
  github: 'GitHub',
  keys: 'API keys',
  billing: 'Billing',
  usage: 'Usage',
  danger: 'Danger zone',
}
