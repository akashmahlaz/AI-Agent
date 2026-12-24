import type { LegalKey } from './legal.types'

type LegalRoutePath = '/terms' | '/privacy' | '/cookies' | '/dpa' | '/acceptable-use'

/**
 * The five legal documents, in the order of their tabs and of Previous / Next.
 * Only names live here, so a page loads the words of its own document alone.
 */
export const LEGAL_INDEX: { key: LegalKey; to: LegalRoutePath; title: string; shortName: string; description: string }[] = [
  { key: 'terms', to: '/terms', title: 'Terms of Service', shortName: 'Terms', description: 'The agreement between you and us for using the service.' },
  {
    key: 'privacy',
    to: '/privacy',
    title: 'Privacy Policy',
    shortName: 'Privacy',
    description: 'What personal data we collect, why, how long we keep it, and your rights.',
  },
  { key: 'cookies', to: '/cookies', title: 'Cookie Policy', shortName: 'Cookies', description: 'The cookies we use, why, and how to change your choices.' },
  {
    key: 'dpa',
    to: '/dpa',
    title: 'Data Processing Agreement',
    shortName: 'Data processing',
    description: 'How we process personal data on behalf of business customers.',
  },
  {
    key: 'acceptable-use',
    to: '/acceptable-use',
    title: 'Acceptable Use Policy',
    shortName: 'Acceptable use',
    description: 'What you may and may not do with the service.',
  },
]

export function legalEntry(key: LegalKey) {
  const i = LEGAL_INDEX.findIndex((d) => d.key === key)
  const at = (k: number) => LEGAL_INDEX[(k + LEGAL_INDEX.length) % LEGAL_INDEX.length]!
  return { doc: at(i), prev: at(i - 1), next: at(i + 1) }
}

export const LAST_UPDATED = '18 December 2026'
export const EFFECTIVE = '1 January 2027'
