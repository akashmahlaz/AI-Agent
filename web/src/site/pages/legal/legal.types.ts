/** Typed content of the legal documents. LegalPage renders it. */

/** Pages a legal document can link to. */
export type LegalRoute = '/terms' | '/privacy' | '/cookies' | '/dpa' | '/acceptable-use' | '/contact' | '/pricing' | '/security'

/** Stands for the product name inside text, so it comes from brand.ts. */
export const N = { name: true } as const

/** A run of text: plain words, the product name, bold, code, or a link. */
export type Inline = string | typeof N | { b: Inline[] } | { code: string } | { to: LegalRoute; hash?: string; t: Inline[] }

export type Block =
  | { p: Inline[] }
  | { h3: string }
  | { ul: Inline[][] }
  | { table: { head: string[]; rows: Inline[][][] } }
  /** The cookie choices panel, on the cookies page only. */
  | { cookiePrefs: true }

export type LegalSection = { id: string; title: string; blocks: Block[] }

export type LegalKey = 'terms' | 'privacy' | 'cookies' | 'dpa' | 'acceptable-use'

export type LegalDoc = {
  key: LegalKey
  /** "agreement" or "policy", for "Questions about this …?" */
  noun: string
  lead: Inline[]
  /** The "In short" box. */
  short: Inline[][]
  sections: LegalSection[]
}
