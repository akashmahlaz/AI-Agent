# love

A coding agent in your terminal: one line to write in, and every step of the
work above it as it happens.

```sh
curl -fsSL https://lovecode.in/install.sh | sh
love
```

In a project it opens right there. In your home folder, where a new terminal
begins, it lists your projects: choose one, or write a name and it makes the
folder. It never works on your whole home, which holds your keys too.

It runs on macOS and Linux (there it needs `bubblewrap`), and on Windows inside
WSL. Once a day it looks for a newer version, checks it and takes it for the
next start; `love update` does so now, and `LOVE_NO_UPDATE=1` turns it off.
From source: `cargo install --path cli --locked`.

To release: raise `version` in `Cargo.toml` and push to main.

love needs a lovecode account, and a free one is enough. The first start asks
you to sign in, which brings the models of your plan with no key to paste. Over
SSH, sign in from another device. Once you are in, `/connect` adds a key of your
own, OpenRouter through your browser, a key that is already in your shell, or a
model that runs on this computer with Ollama or LM Studio, and takes one out
again.

While a lovecode model thinks, the line at the bottom shows your plan and how
much of what it includes is used; `/usage` shows more. The terminal and the web
count together, and your own keys don't count. A task at work when the
allowance ends gets some room to finish. Esc always goes one step back, and a key that doesn't work can
be put right where you wrote it. On a Mac
keys rest in the Keychain; elsewhere in `~/.config/lovecode/config.json`,
which only you can read.

A model on this computer needs room for a whole task. Ollama gives it little
by itself, so start it with `OLLAMA_CONTEXT_LENGTH=64000 ollama serve`.

| Start it with | |
| --- | --- |
| `love "what to do"` | Open it and begin |
| `love -c` | Go on with the last chat of this folder |
| `love -p "what to do"` | Do it with no window, and print the answer |
| `love update` | Get the newest version now |
| `love mcp` | Tools from elsewhere: list, add and remove them |
| `love login` | Sign in to lovecode: your plan's models, and your cloud tasks among your chats |

In a script or CI, `love -p` prints only the answer; its steps go to standard
error, and it exits with 0 when the work is done and 1 when it couldn't. It
changes files and runs commands closed in, as the window does, and says no to
what would need your yes; `--yes` allows everything. `love -p -` reads the task
from a pipe, `-c` goes on with the last chat, and `LOVECODE_TOKEN`, an API key
from lovecode's settings, takes the place of `love login`.

## Your line

| Type | What it does |
| --- | --- |
| `/` | new, sessions, model, connect, diff, undo, commit, review, away, back, init, mcp, usage, login, logout, help, copy, exit |
| `@` | Points at a file |
| `!command` | Runs it yourself; the agent sees what came out |

| Key | What it does |
| --- | --- |
| enter | Send, also while it works: it reads that before its next step |
| esc | Stop, or go one step back |
| ctrl+o | The model's last thought, whole |
| shift+tab | How freely it works |
| alt+enter, ctrl+j | A new line |
| up, down | What you wrote before |
| ctrl+v, or drop a file | Show it a picture |
| ctrl+c twice | Leave |

## What you see while it works

- The chat begins at the top, and your line stays at the bottom. At the chat's
  end, one block says what happens now and for how long, and right under it runs
  what comes of it: the thought, or what a command prints.
- The bars beside it are the pulse: each is a moment, and its height is how much
  came in. A flat line means the model is silent. When the work is done, its
  whole pulse stays in the last row.
- "Waiting for" a model means it was asked and hasn't answered. When its
  provider allows no more for now, love says so in the provider's words and
  counts down.
- To save round trips, a small project (up to 24 KB) goes to the model whole with
  your first message, and in a bigger one the files you name do. Files that may
  hold secrets, such as `.env` or keys, never go along by themselves.
- What was done stays: `Update(file)` with the changed lines, and
  `Bash(command)` with how it ended. A green dot went well, a red one didn't.
  `/diff` shows every change whole.
- Under your line: how freely it works, the model and its effort, and how much
  of the model's room this chat takes. When that gets full, older output is
  left out by itself.

Not every model shows its thoughts.

## How freely it works

- **Asks before every change:** nothing is changed or run without a yes.
- **Free in this folder** (the usual one): it changes files here, and runs
  commands closed in. They can write only in this folder and have no internet.
  What needs more is asked first; a yes can
  hold for every command that begins the same. Without a sandbox (`sandbox-exec` on a Mac,
  `/usr/bin/bwrap` on Linux) every command asks.
- **Does anything without asking:** nothing asks.

## Tools from elsewhere

love speaks the Model Context Protocol, so it can use the tools of GitHub,
Linear, a database or a program of your own:

```sh
love mcp add wiki https://mcp.deepwiki.com/mcp
love mcp add github https://api.githubcopilot.com/mcp/ --header 'Authorization: Bearer ${GITHUB_TOKEN}'
love mcp add db --env DATABASE_URL='${DATABASE_URL}' -- npx -y some-database-server
```

Written as `'${NAME}'`, in single quotes, a secret stays in your shell and only
its name is saved. `love mcp` lists them, `love mcp remove NAME` takes one out,
and `/mcp` shows which tools are there now. Servers that need a sign-in through
the browser don't work yet; a key does.

With `--project` a server goes into `.mcp.json`, the file other agents read too,
for everybody in the project. What a project brings starts only after you have
looked at it with `/mcp` and said `/mcp allow`; if it changes, love asks again.

These tools work outside your folder, where `/undo` doesn't reach. So love asks
before each one, unless the server says that it only looks.

## Chats

Every message goes into the chat's file the moment it is there
(`~/.local/share/lovecode/chats`, one folder for each project, readable only by
you). `/sessions` opens one from before; ctrl+x twice deletes it.

## Undo, commit and the cloud

`/undo` puts back what the agent changed and leaves alone a file you have
changed since. It uses a store of its own under `~/.local/share/lovecode`,
never your repository. `/commit` commits exactly the files the agent changed,
with your own git, name and hooks. If you had changes of your own in one of
those files, they are in the commit too.

`/away` takes the chat to the cloud, also in the middle of work: the changes go
to a branch `love/…` on GitHub, and a lovecode task goes on from there with
everything that was said. Close the computer, and answer it from your phone.
What files and commands printed stays on this computer. `/away fix the login`
starts something new there right away.

`/back` brings it here again: what was said, and what changed. `/undo` works on
it too. If you changed the same places here meanwhile, your files stay as they
are and the cloud's work is put on a branch to merge. `/back now` stops a task
that still works, and `/back` with a task's link brings any task of this
project. Your own branch and index are never touched.

`love login` opens lovecode in your browser. A yes there gives this computer a
key of its own, which you can take back in Settings. On a computer without a
browser the page shows a code to paste, and an API key from Settings works too.

## Why it is fast

- Your line stays at the bottom and the chat stands above it. Rows that leave at
  the top go into the terminal's own scrollback. Only what changed is sent, and
  only when something changed: a letter you type is one byte.
- The line to the provider is opened while you write. Your words are searched
  for in the project meanwhile, on this computer, and what is found goes along
  with your message, so the model needs fewer steps.
- Everything it reads in a step is read at once.
- The undo point is made while you write, from what git already knows.
- The program is 4.4 MB and waits with about 8 MB of memory, on Linux.

## How it is made

- `src/agent/mod.rs` compiles in the server's own files (`server/src/agent`):
  the model clients, the file tools, the edits, the sandbox, the test counts
  and the rules for when work is done. A fix there is a fix here.
- `src/agent/brain.rs`, `hands.rs`, `voice.rs`, `snapshot.rs`: the loop, what
  it may do, what it is told, and undo.
- `src/term.rs`, `text.rs`, `input.rs`: rows, words and your line.
- `src/app.rs`, `pick.rs`, `connect.rs`: the window, its lists, connecting.
- `tests/`: how answers, tables, code, diffs and output look as rows.
- `src/scout.rs`, `session.rs`: looking ahead, and chats that stay.
- `src/providers.rs`, `keys.rs`, `config.rs`, `cloud.rs`: who can think, their
  keys, and lovecode in the cloud.
