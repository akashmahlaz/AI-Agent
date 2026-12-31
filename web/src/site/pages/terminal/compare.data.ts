/** love next to the others. Every word about another tool is
    from its maker's own documentation on the day in CHECKED; look there again
    before changing a row. love's column must be as true: what it lacks stays. */
export const CHECKED = '31 December 2026'

export const TOOLS: readonly { name: string; docs?: string }[] = [
  { name: 'love' },
  { name: 'Claude Code', docs: 'https://code.claude.com/docs/en/overview' },
  { name: 'Codex CLI', docs: 'https://developers.openai.com/codex/cli' },
  { name: 'opencode', docs: 'https://opencode.ai/docs' },
]

/** One row for each question; answers in the order of TOOLS. */
export const ROWS: readonly { ask: string; is: readonly [string, string, string, string] }[] = [
  {
    ask: 'Commands, before you set anything up',
    is: [
      'Closed in. They write only in this folder, can’t read your keys or documents, and have no internet.',
      'Permission prompts. Its sandbox is off until you turn it on.',
      'Closed in. They write only in the workspace and have no internet.',
      'Rules for what to allow, ask or deny. They begin with allow.',
    ],
  },
  {
    ask: 'Taking changes back',
    is: [
      '/undo, for its edits and for what its commands changed.',
      '/rewind, for files it edited. A file that only a command changed stays changed.',
      'Its docs suggest Git checkpoints before and after a task.',
      '/undo and /redo.',
    ],
  },
  {
    ask: 'From your terminal to the cloud',
    is: [
      '/away sends the chat you are in, and /back brings it home.',
      '--cloud starts a new task there, and --teleport brings it home. An open chat can’t be sent from the terminal.',
      'Cloud tasks begin on the web, in the desktop app or on a phone.',
      'The work stays on your machine, and you can reach it from elsewhere.',
    ],
  },
  {
    ask: 'Models',
    is: [
      'Those in your plan, your own key from 14 providers, or one on your computer.',
      'Claude, from Anthropic or a cloud provider.',
      'OpenAI’s, and others through its config file.',
      'A large catalog of providers, or one on your computer.',
    ],
  },
  { ask: 'Tools through MCP', is: ['Yes, with a key. Signing in through the browser isn’t there yet.', 'Yes.', 'Yes.', 'Yes.'] },
  { ask: 'Windows', is: ['Only inside WSL.', 'Yes, without WSL too.', 'Yes, without WSL too.', 'Yes, without WSL too.'] },
  {
    ask: 'An account with its maker',
    is: ['Needed. A free one is enough.', 'A Claude account, an API key or a cloud provider.', 'ChatGPT or an API key.', 'Not needed.'],
  },
  { ask: 'Open source', is: ['You can read the code; it has no licence yet.', 'No.', 'Yes, Apache 2.0.', 'Yes, MIT.'] },
]

/** Who should stay where they are, in the order of TOOLS. */
export const STAYS: readonly string[] = [
  'You want it closed in from the first minute, and one chat that moves between your desk and your phone.',
  'You pay for Claude already and want only that, or you work on Windows without WSL.',
  'You pay for ChatGPT already and want only that, or you work on Windows without WSL.',
  'You want no account at all, a licence to build on, or Windows without WSL.',
]
