/** How a task goes, in four steps, as the sign-up and setup screens show it. */
export interface Step {
  name: string
  /** What happens in it, as the sign-up screen says it. */
  role: string
  /** Its colour class on the setup screen (q1 to q4). */
  tone: 'q1' | 'q2' | 'q3' | 'q4'
  /** The verb used in the setup screen's "what happens next" row. */
  verb: string
}

export const STEPS: readonly Step[] = [
  { name: 'Read', role: 'Your code first, then a plan', tone: 'q1', verb: 'reads' },
  { name: 'Write', role: 'The change, in a private sandbox', tone: 'q2', verb: 'writes' },
  { name: 'Test', role: 'Your suite, and the missing cases', tone: 'q3', verb: 'tests' },
  { name: 'Check', role: 'Every line, before you see it', tone: 'q4', verb: 'checks' },
]
