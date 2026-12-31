import type { Scene } from '@/site/love/love-screen'

/** One session with love, line by line, as it was recorded. `about` is what
    the picture shows, for who can't see it. */
export const SESSION: readonly { scene: Scene; type: string; title: string; text: string; about: string }[] = [
  {
    scene: 'fix',
    type: 'The coupon comes off after tax. Fix it, and add a test',
    title: 'Say what’s wrong',
    text: 'It reads the code, writes a test that fails, fixes the cause and runs the test again.',
    about: 'love reads the cart and its tests, adds a test that fails with 216 where 212.4 is right, changes one line in src/cart.js and shows that 2 tests passed.',
  },
  {
    scene: 'diff',
    type: '/diff',
    title: 'See every line',
    text: 'Everything it changed, before you keep any of it.',
    about: 'love shows the changed line in src/cart.js and the new test in src/cart.test.js.',
  },
  {
    scene: 'ask',
    type: 'Format the code with prettier',
    title: 'It asks before it goes further',
    text: 'Commands stay inside your project, with no internet. This one needs both, so the choice is yours.',
    about: 'love asks whether npm install may use the internet and leave the folder. After a yes it installs prettier and formats the files.',
  },
  {
    scene: 'undo',
    type: '/undo',
    title: 'Change your mind',
    text: 'Your files go back to how they were. Your git history is never touched.',
    about: 'love puts four files back as they were.',
  },
  {
    scene: 'away',
    type: '/away and cover the empty cart too',
    title: 'Close the laptop',
    text: 'The whole chat and your changes go on in the cloud. Follow along from your phone.',
    about: 'love moves the chat to the cloud and shows the link where it goes on.',
  },
  {
    scene: 'back',
    type: '/back',
    title: 'Pick it up again',
    text: 'What the cloud did lands in your folder, and the chat goes on here.',
    about: 'love brings back the test for an empty cart that was written in the cloud, and says that all three tests pass.',
  },
]

/** How freely it works, in the words and colours of love's own last row. */
export const MODES = [
  { row: '⏵⏵ free in this folder', color: '#ffaf00', text: 'The usual one. It changes files here and runs commands closed in: they write only in this folder and have no internet. Anything more, it asks.' },
  { row: '⏵⏵ does anything without asking', color: '#ff7f7f', text: 'Nothing is asked. For a container or a machine you can throw away.' },
  { row: '⏸ asks before every change', color: '#5fafff', text: 'No file changes and no command runs until you say yes.' },
] as const

export const KEYS: readonly (readonly [key: string, what: string])[] = [
  ['@', 'Point at a file'],
  ['!', 'Run a command yourself; it sees what came out'],
  ['/', 'Every command, from a new chat to a commit'],
  ['ctrl+v', 'Show it a picture'],
  ['enter', 'Send, even while it works'],
  ['ctrl+o', 'Read its last thought, whole'],
  ['esc', 'Stop it, or go one step back'],
]
