/** Data for the article "Why we gave our agents a reviewer": contents, figures and code. */

export const CONTENTS = [
  { id: 's1', label: 'The bug that passed every check' },
  { id: 's2', label: 'Marking your own homework' },
  { id: 's3', label: 'What a reviewer actually does' },
  { id: 's4', label: 'Fresh eyes, on purpose' },
  { id: 's5', label: 'When the reviewer says no' },
  { id: 's6', label: 'What it costs' },
  { id: 's7', label: 'What we would tell you' },
] as const

export const LOOP = [
  { agent: 'plan', letter: 'P', name: 'Planner', note: 'Reads, plans, splits' },
  { agent: 'code', letter: 'C', name: 'Coder', note: 'Writes each part' },
  { agent: 'test', letter: 'T', name: 'Tester', note: 'Breaks it on purpose' },
  { agent: 'review', letter: 'R', name: 'Reviewer', note: 'Reads every line' },
] as const

/** Figure 3: where problems were caught, out of every 100 found (sample data). */
export const CAUGHT = [
  { who: 'Tester', letter: 'T', agent: 'a-test', value: 46, fill: 'linear-gradient(90deg,#ffd1e2,#ff8fb6)' },
  { who: 'Reviewer', letter: 'R', agent: 'a-review', value: 31, fill: 'linear-gradient(90deg,#d4f0de,#7fd6a4)' },
  { who: "Coder's checks", letter: 'C', agent: 'a-code', value: 15, fill: 'linear-gradient(90deg,#cfdcff,#8faaff)' },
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

export const REVIEW_YML = `‹c›# Optional. Commit this to tune the Reviewer for one repository.‹/›
‹k›reviewer‹/›:
  ‹k›mode‹/›: deep
  ‹k›sees‹/›: [task, plan, diff, tests]   ‹c›# never the coder's reasoning‹/›
  ‹k›block_on‹/›:
    - ‹s›money, rounding and currency‹/›
    - ‹s›auth, sessions and permissions‹/›
    - ‹s›migrations without a rollback‹/›
  ‹k›ignore‹/›:
    - ‹s›"**/*.snap"‹/›
    - ‹s›"docs/**"‹/›`

