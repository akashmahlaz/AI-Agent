/** The four agents every workspace starts with, in the order they join. */
export interface Agent {
  letter: string
  name: string
  /** What the agent does, as the sign-up screen says it. */
  role: string
  /** Its avatar colour class on the setup screen (q1 to q4). */
  tone: 'q1' | 'q2' | 'q3' | 'q4'
  /** The verb used in the setup screen's "what happens next" row. */
  verb: string
}

export const TEAM: readonly Agent[] = [
  { letter: 'P', name: 'Planner', role: 'Splits the work into parts', tone: 'q1', verb: 'plans' },
  { letter: 'C', name: 'Coder', role: 'Writes the change, one part each', tone: 'q2', verb: 'writes' },
  { letter: 'T', name: 'Tester', role: 'Breaks it on purpose', tone: 'q3', verb: 'tests' },
  { letter: 'R', name: 'Reviewer', role: 'Reads every line before you do', tone: 'q4', verb: 'reviews' },
]
