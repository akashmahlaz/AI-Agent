/** Data for the article "What a second reader catches": contents, figures and code. */

import { NAME } from '@/lib/brand'

export const CONTENTS = [
  { id: 's1', label: 'The bug that passed every check' },
  { id: 's2', label: 'Marking your own homework' },
  { id: 's3', label: 'What a second reader does' },
  { id: 's4', label: 'Fresh eyes, on purpose' },
  { id: 's5', label: 'When the reader says no' },
  { id: 's6', label: 'What it costs' },
  { id: 's7', label: 'What we would tell you' },
] as const

export const LOOP = [
  { agent: 'main', name: NAME, note: 'Reads, writes, tests' },
  { agent: 'review', name: 'Second reader', note: 'Reads every line' },
] as const

/** Figure 3: where problems were caught, out of every 100 found (sample data). */
export const CAUGHT = [
  { who: 'Running tests', letter: '1', agent: 'a-test', value: 46, fill: 'linear-gradient(90deg,#ffd1e2,#ff8fb6)' },
  { who: 'Second reader', letter: '2', agent: 'a-review', value: 31, fill: 'linear-gradient(90deg,#d4f0de,#7fd6a4)' },
  { who: 'Its own last look', letter: '3', agent: 'a-code', value: 15, fill: 'linear-gradient(90deg,#cfdcff,#8faaff)' },
  { who: 'Human review', letter: 'Y', agent: null, value: 8, fill: 'linear-gradient(90deg,#d9d7d3,#8a8b94)' },
] as const

/* Code samples. Colour marks are explained in ../docs/code.tsx. */

export const ROUNDING_TS = `‹k›export function‹/› lineTotal(qty: ‹k›number‹/›, price: ‹k›number‹/›) {
  ‹c›// rounds every line: totals of many lines can drift‹/›
  ‹k›return‹/› Math.round(qty * price * ‹n›100‹/›) / ‹n›100‹/›
}

‹k›export function‹/› invoiceTotal(lines: Line[]) {
  ‹k›return‹/› lines.reduce((sum, l) => sum + lineTotal(l.qty, l.price), ‹n›0‹/›)
}`

export const AGENT_SETUP = `‹k›Name‹/›          Billing reader
‹k›Kind‹/›          Reviews
‹k›Joins when‹/›    ‹s›billing/**‹/› changes
‹k›Instructions‹/›  Check money, rounding and currency.
              Ask where the total the customer pays is computed.
              Skip style and naming.`
