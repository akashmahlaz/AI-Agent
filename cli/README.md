# love

A coding agent in your terminal. The warm light is you, the blue light is the
agent. They meet when you ask for something, and your code shows only where
the light falls.

```sh
cargo install --path cli --locked   # from the repository's folder
cd your/project
love
```

The first start brings you a model: sign in to OpenRouter in your browser, use
a key that is already in your shell, paste one, or pick a model that runs on
this computer with Ollama or LM Studio. `/connect` adds more later. On a Mac
keys rest in the Keychain; elsewhere in `~/.config/lovecode/config.json`,
which only you can read. `love --help` lists the rest.

A model on this computer needs room for a whole task. Ollama gives it little
by itself, so start it with `OLLAMA_CONTEXT_LENGTH=64000 ollama serve`.

## Your line

| Type | What it does |
| --- | --- |
| `/` | Every command: connect, model, new, permissions, review, cloud, init, copy |
| `@` | Points at a file, and shows its first lines |
| `!command` | Runs it yourself; the agent sees what came out |
| tab | The row under it: branch, model and effort, how freely, files |
| ctrl+v, or drop a file | Shows it a picture |

## Keys

| Key | What it does |
| --- | --- |
| enter | Begin, say yes, or keep the change |
| esc | Stop, and go on |
| shift+tab | How freely it works |
| ← → | Walk through the change |
| ctrl+g | Send the work to the cloud |
| ctrl+z | Put everything back |
| alt+enter, ctrl+j | A new line in your message |
| ctrl+o | Opens the page a key is made on |
| ctrl+c | Leave |

## How freely it works

- **Asks first:** nothing is changed or run without a yes.
- **Free in this folder** (the usual one): it changes files here, and runs
  commands closed in. They can write only in this folder and have no internet.
  What needs more asks. Without a sandbox (`sandbox-exec` on a Mac,
  `/usr/bin/bwrap` on Linux) every command asks.
- **Free everywhere:** nothing asks.

## What is kept and undone

*Keep it* commits exactly the files the agent changed, with your own git, name
and hooks. If you had changes of your own in one of those files, they are in
the commit too. *Undo* puts back what the agent changed and leaves alone a file
you have changed since. It uses a store of its own under
`~/.local/share/lovecode`, never your repository.

ctrl+g pushes the work to a branch `love/…` on GitHub and starts a lovecode
task from it. Your own branch and files stay as they are. `love cloud` connects
it once.

## How it is made

- `src/agent/mod.rs` compiles in the server's own files (`server/src/agent`):
  the model clients, the file tools, the edits, the sandbox, the test counts
  and the rules for when work is done. A fix there is a fix here.
- `src/light.rs`, `screen.rs`: the light, and the cells sent to the terminal.
  The light steps back from wherever words stand, so they can be read.
- `src/letters.rs`, `pictures.rs`: the serif, set as pictures over the cells.
- `src/providers.rs`, `keys.rs`, `config.rs`: who can think, and their keys.
- `src/world.rs`: shows what the agent did, one thing after another.
- `src/window/`: the views, keys and words; its lists; and `/connect`.
- `src/reach.rs`: what the window asks for that takes a while.

Ghostty, Kitty, WezTerm and iTerm2 show the real letters, by the Kitty
graphics protocol; love asks the terminal whether it can. Others get the same
words in their own font, bold. `LOVE_LETTERS=plain` keeps to that by hand.
Below 24-bit colour the light comes in steps.

The letters are Instrument Serif (`fonts/`, SIL Open Font License).
