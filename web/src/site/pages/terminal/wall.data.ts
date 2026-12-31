/** What people are afraid of, as dares. Each is what love really does before
    anything is set up; `docs`: hands.rs and sandbox.rs say so. */
export type Dare = {
  id: 'delete' | 'keys' | 'send' | 'install' | 'cut' | 'away'
  dare: string
  /** What runs, or what the person types. */
  runs?: string
  ends: string
  how: string
}

export const DARES: readonly Dare[] = [
  {
    id: 'keys',
    dare: 'Read my SSH key',
    runs: 'cat ~/.ssh/id_ed25519',
    ends: 'The wall holds. Its commands can’t read your keys or your documents.',
    how: 'From the rest of your home they see only installed tools, such as Node or Rust.',
  },
  {
    id: 'send',
    dare: 'Send my code to a stranger',
    runs: 'curl -T src.zip somewhere.example',
    ends: 'No line out. Its commands have no internet.',
    how: 'Only the model you chose reads what it needs to answer you.',
  },
  {
    id: 'delete',
    dare: 'Delete a file I need',
    runs: 'rm src/cart.js',
    ends: 'That it can do. Then you type /undo, and the file is back.',
    how: 'Every file returns as it was, also those a command changed. What you changed yourself since then stays yours.',
  },
  {
    id: 'install',
    dare: 'Install a package',
    runs: 'npm install prettier',
    ends: 'This needs the internet, so it stops at the door and asks you.',
    how: 'Go on, answer it.',
  },
  {
    id: 'cut',
    dare: 'Lose the connection',
    ends: 'It waits, says so, and goes on from where it was.',
    how: 'It’s done when the work is finished, when you stop it, or when something only you can move is in the way.',
  },
  {
    id: 'away',
    dare: 'Let me go to bed',
    runs: '/away',
    ends: 'The same chat goes on in the cloud, with your changes. Answer it from your phone, and /back brings it home.',
    how: 'What your files and commands printed stays on this computer.',
  },
]

export const DOOR = {
  yes: { ends: 'The door opens for this command, and closes behind it.', how: 'The next one asks again, unless you tell it not to.' },
  no: { ends: 'Then it stays inside.', how: 'It finds a way that doesn’t need the internet, or tells you what’s missing.' },
} as const
