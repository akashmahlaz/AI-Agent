// The design's "Preview a state" menu for the palette (in its footer).
export const PALETTE_STATES = [
  ['suggest', 'Suggestions'],
  ['search', 'Searching “billing”'],
  ['task', 'A sentence becomes a task'],
  ['nested', 'Nested page: switch workspace'],
  ['none', 'No results'],
  ['offline', 'Search offline'],
  ['loading', 'Loading results'],
  ['closed', 'Palette closed'],
] as const
export type PaletteState = (typeof PALETTE_STATES)[number][0]
