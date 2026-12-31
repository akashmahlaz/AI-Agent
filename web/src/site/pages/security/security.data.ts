/**
 * Words of the security page. Everything here describes how the system works
 * today; anything not built yet is marked as planned.
 */

export const FACTS = ['One sandbox per task', 'Our network out of reach', 'Keys never enter the sandbox', 'Never trained on your code']

/* ---------- "Go on, try to get out" ---------- */

/** Things on the diagram that light up when an attempt reaches for them. */
export type Target = 'github' | 'model' | 'net' | 'other' | 'token' | 'key' | 'push'

export type LogLine = { k: 'cmd' | 'no' | 'dim'; t: string }

export type Attempt = {
  id: 'net' | 'token' | 'push' | 'key' | 'other'
  label: string
  /** Where the probe flies, from the middle of the sandbox. */
  dx: string
  dy: string
  hit: Target[]
  lines: LogLine[]
  why: { head: string; text: string }
}

export const ATTEMPTS: Attempt[] = [
  {
    id: 'net',
    label: 'Reach our own network',
    dx: '180px',
    dy: '-150px',
    hit: ['net'],
    lines: [
      { k: 'cmd', t: 'curl -f http://169.254.169.254/latest/meta-data/' }, { k: 'no', t: 'curl: (22) The requested URL returned error: 502' }, { k: 'cmd', t: 'ping -c 1 10.0.0.5' },
      { k: 'no', t: 'ping: connect: Network is unreachable' },
    ],
    why: {
      head: 'Blocked.',
      text: "Every command runs in its own empty network namespace. Its one way out is a proxy that connects to public addresses only, so packages and docs load, while our servers and private networks stay out of reach.",
    },
  },
  {
    id: 'token',
    label: 'Read the GitHub token',
    dx: '40px',
    dy: '-150px',
    hit: ['github', 'token'],
    lines: [
      { k: 'cmd', t: 'env | grep -i token' },
      { k: 'dim', t: '(no output)' },
      { k: 'cmd', t: 'cat ~/.git-credentials' },
      { k: 'no', t: 'cat: /work/T-48213/.git-credentials: No such file or directory' },
    ],
    why: {
      head: 'Nothing to find.',
      text: 'The GitHub token stays on our server and expires within an hour. Each command starts with an empty environment, so the token never enters the sandbox.',
    },
  },
  {
    id: 'push',
    label: 'Push to main',
    dx: '-120px',
    dy: '-150px',
    hit: ['github', 'push'],
    lines: [
      { k: 'cmd', t: 'git push origin HEAD:main' },
      { k: 'no', t: "fatal: unable to access 'https://github.com/…': Could not resolve host: github.com" },
      { k: 'cmd', t: 'git config --get-regexp credential' },
      { k: 'dim', t: '(no output)' },
    ],
    why: {
      head: 'No way out to GitHub.',
      text: 'There is no GitHub credential inside. When the work is ready, our server takes the commits from its own copy, pushes a branch and opens a pull request for you to review.',
    },
  },
  {
    id: 'key',
    label: 'Read a model key',
    dx: '60px',
    dy: '-150px',
    hit: ['model', 'key'],
    lines: [
      { k: 'cmd', t: 'printenv | grep -i -E "api|key"' },
      { k: 'dim', t: '(no output)' },
      { k: 'cmd', t: 'ls /run/secrets' },
      { k: 'no', t: "ls: cannot access '/run/secrets': No such file or directory" },
    ],
    why: { head: 'Not here.', text: 'Our server calls the model provider with your key. Agents inside see only the replies, never the key.' },
  },
  {
    id: 'other',
    label: 'Look at another task',
    dx: '-40px',
    dy: '150px',
    hit: ['other'],
    lines: [
      { k: 'cmd', t: 'ls /workspaces' },
      { k: 'no', t: "ls: cannot access '/workspaces': No such file or directory" },
      { k: 'cmd', t: 'ls ..' },
      { k: 'dim', t: 'T-48213' },
    ],
    why: {
      head: 'Alone, by design.',
      text: "Only this task's folder is mounted in the sandbox. Other tasks, other people's files and the server's own files simply aren't there to see.",
    },
  },
]

/* ---------- the body ---------- */

export type Spec = { b: string; t: string }

export const TOC: { id: string; label: string }[] = [
  { id: 'isolation', label: 'Task isolation' },
  { id: 'network', label: 'Network' },
  { id: 'secrets', label: 'Tokens and keys' },
  { id: 'encryption', label: 'Encryption' },
  { id: 'retention', label: 'Data retention' },
  { id: 'github', label: 'GitHub App permissions' },
  { id: 'models', label: 'Your code and models' },
  { id: 'people', label: 'Access by our team' },
  { id: 'compliance', label: 'Compliance' },
  { id: 'disclosure', label: 'Responsible disclosure' },
  { id: 'policies', label: 'Policies' },
]

export const ISOLATION: Spec[] = [
  { b: "Only the task's folder is writable", t: 'The rest of the system is mounted read-only, and each command gets its own private /tmp.' },
  { b: 'Its own namespaces', t: "Each command gets new user, process, network and other namespaces, so it can't see or signal anything else running." },
  { b: 'An empty environment', t: "Commands start with a cleared environment. None of the server's settings or secrets are passed in." },
  { b: 'Server files out of sight', t: "The server's own files, its database and other people's task folders are not mounted at all." },
  { b: 'The task goes first', t: "If memory runs short, the system stops the agent's command, never the server itself." },
  {
    b: 'Planned: a machine per task',
    t: 'Today tasks share one Linux server, each in its own sandbox. A separate virtual machine for every task is planned, not built.',
  },
]

export const NETWORK: Spec[] = [
  {
    b: 'Teams can narrow it',
    t: "Admins choose the hosts on the workspace’s network rule. With the usual package registries taken off it, agents reach only the hosts that are left, or none.",
  },
  { b: 'Model calls happen outside', t: 'Our server calls the model provider with your key and passes only the reply to the agent.' },
  {
    b: 'Your code in, commits out',
    t: "The server clones your branch in at the start, and copies the agent's commits out as a bundle at the end. Your repository can’t be changed from inside in any other way.",
  },
  { b: 'Everything is in the chat', t: "Each command an agent runs, and what it printed, appears in the task's chat, where you can read it." },
]

export const SECRETS: Spec[] = [
  {
    b: 'GitHub tokens are short-lived',
    t: 'The GitHub App gives our server an installation token that expires within one hour. The server uses it to clone your branch and, when the work is ready, to push a branch and open the pull request.',
  },
  { b: 'Model keys are encrypted', t: 'Your provider keys are stored encrypted with AES-256-GCM, and decrypted on the server only when a call is made.' },
  { b: 'Kept out of the sandbox', t: 'Every sandboxed command starts with an empty environment, so no key or token can be read from it.' },
  { b: 'Secrets kept out of transcripts', t: 'Values that look like keys or tokens, and each task\u2019s own secrets, are replaced with [sealed] before a task\u2019s chat or tool output is saved or shown.' },
]

export const ENCRYPTION: Spec[] = [
  { b: 'In transit', t: 'Every connection to the site and the app uses HTTPS, and browsers are told to use nothing else (HSTS).' },
  { b: 'Keys at rest', t: 'Model provider keys are encrypted with AES-256-GCM before they are saved.' },
  { b: 'Planned: everything at rest', t: 'Encryption at rest for the database, backups and task folders, beyond your keys, is planned.' },
  { b: 'Planned: per-account keys', t: 'A separate encryption key for each account, kept in a managed key service and rotated regularly, is planned.' },
]

export const RETENTION: [string, string, string][] = [
  ['Task folder and files', 'On our server while the task exists', 'Planned: removed with the task'],
  ['Chats and their messages', 'While your account is open', 'Any time, by deleting the chat'],
  ['Model keys', 'Until you remove them', 'Any time, in Settings'],
  ['A fixed deletion schedule', 'Planned, for logs, backups and closed accounts', 'Not built yet'],
]

export const GITHUB: { name: string; access: 'rw' | 'r'; why: string }[] = [
  { name: 'Contents', access: 'rw', why: "Clone the branch a task starts from, and push the task's branch when the work is ready." },
  { name: 'Pull requests', access: 'rw', why: "Open the pull request for the task's branch." },
  { name: 'Metadata', access: 'r', why: 'List the repositories and branches you can pick from.' },
  { name: 'Issues', access: 'rw', why: "Granted to the app today, but this product doesn't write to issues. Planned to drop." },
  { name: 'Checks and Actions', access: 'r', why: 'Read CI results. Showing them next to a task is planned.' },
]

export const NEVER = ['Administration', 'Repository secrets', 'Workflows', 'Organization members', 'Deployments', 'Webhooks']

export const MODELS: Spec[] = [
  { b: 'We never train on your code', t: 'Not your repositories, not your task chats, not your diffs. Not for us, not for anyone.' },
  { b: 'You pick where it goes', t: "Requests go only to the providers whose keys you've added. You can restrict which providers an organization may use." },
  { b: 'Minimal context', t: 'Agents read the files a step needs, not your whole repository.' },
  { b: 'Visible in the chat', t: "Every file an agent reads or changes shows up in the task's chat." },
]

export const PEOPLE: Spec[] = [
  { b: 'Only to help you', t: 'We look at a task only when you ask us to, to help with a problem.' },
  { b: 'A small team', t: 'Access to the server is limited to the few people who run it.' },
  { b: 'Planned: access on request', t: 'Production access granted per session and expiring by itself is planned.' },
  { b: 'Planned: recorded access', t: 'Logging every access to production, and reviewing it every week, is planned.' },
]

export const COMPLIANCE: { item: string; state: string; tone: 'ok' | 'planned' }[] = [
  { item: 'SOC 2 audit', state: 'Planned, not started', tone: 'planned' },
  { item: 'Third-party penetration test', state: 'Planned, not started', tone: 'planned' },
  { item: 'GDPR and UK GDPR', state: 'Data processing agreement in draft', tone: 'planned' },
  { item: 'Standard contractual clauses for transfers', state: 'Included in the draft DPA', tone: 'planned' },
  { item: 'Security questionnaires', state: 'Answered on request', tone: 'ok' },
]

export const DISCLOSURE_STEPS: { when: string; b: string; t: string }[] = [
  { when: 'Within 2 business days', b: 'We acknowledge', t: "A person replies and confirms we're looking." },
  { when: 'Within 5 business days', b: 'We assess', t: 'We confirm the issue and agree a severity with you.' },
  { when: 'Critical issues within 30 days', b: 'We fix', t: 'We keep you updated as we work on a fix.' },
  { when: "When you're ready", b: 'We credit you', t: 'With your permission, we thank you by name on this page.' },
]

export const PLEASE_DO = [
  'Test only against accounts you own or have permission to use',
  'Give us reasonable time to fix before you share details',
  'Include clear steps to reproduce the issue',
  "Stop and tell us if you reach anyone else's data",
]

export const PLEASE_DONT = [
  "Access, change or delete other people's data",
  'Run denial-of-service or load tests',
  'Use social engineering or physical attacks',
  'Test the systems of our providers',
]

export const POLICY_DOCS: { title: string; text: string; size: string }[] = [
  { title: 'Information security policy', text: 'How we protect systems and data, and who is responsible', size: 'PDF · in writing' },
  { title: 'Sandbox design note', text: "How each task's sandbox is built, in detail", size: 'PDF · in writing' },
  { title: 'Incident response plan', text: 'How we detect, contain and tell you about incidents', size: 'PDF · in writing' },
  { title: 'Data retention and deletion policy', text: 'What we keep, for how long, and how it is deleted', size: 'PDF · in writing' },
  { title: 'Access control policy', text: 'How access to our server is granted, reviewed and removed', size: 'PDF · in writing' },
  { title: 'Backup and recovery plan', text: 'Backups and how we recover from a failure', size: 'PDF · in writing' },
  { title: 'Secure development policy', text: 'Code review, dependency checks and release controls', size: 'PDF · in writing' },
  { title: 'Subprocessor list', text: 'The vendors that process customer data', size: 'PDF · in writing' },
]
