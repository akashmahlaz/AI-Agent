# love

A coding agent in your terminal. The warm light is you, the blue light is the
agent. They meet when you ask for something, and your code shows only where
the light falls.

```sh
cargo install --path cli --locked   # from the repository's folder
cd your/project
love
```

The first start asks for an API key (OpenRouter, Anthropic or OpenAI). It is
kept in `~/.config/lovecode/config.json`, which only you can read. `love --help`
lists the rest.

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
- `src/light.rs`, `letters.rs`, `screen.rs`: the light, the serif cut into
  block characters, and the cells sent to the terminal.
- `src/world.rs`: shows what the agent did, one thing after another.
- `src/window.rs`: the views, keys and words.

Ghostty, Kitty and foot draw the letters exactly as designed (2 × 4 dots a
cell). Others get 2 × 3 or 2 × 2; `LOVE_LETTERS=octant`, `sextant` or
`quadrant` decides it by hand. Below 24-bit colour the light comes in steps.

The letters are Instrument Serif (`fonts/`, SIL Open Font License).
