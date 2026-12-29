// The settings sections, kept apart from the page's sample data so the
// route's search check stays small.
export const SECTIONS = ['account', 'notifications', 'instructions', 'memory', 'keys', 'team', 'usage', 'billing', 'providers', 'github', 'danger'] as const
export type SectionId = (typeof SECTIONS)[number]

export const SECTION_NAMES: Record<SectionId, string> = {
  account: 'Account',
  notifications: 'Notifications',
  instructions: 'Instructions',
  memory: 'Memory',
  team: 'Members',
  providers: 'AI models',
  github: 'Code',
  keys: 'Your API keys',
  billing: 'Billing',
  usage: 'Plan and usage',
  danger: 'Danger zone',
}
