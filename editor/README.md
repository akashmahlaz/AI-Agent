# lovecode for Mac

The code editor, native: SwiftUI and AppKit draw it, and a Rust engine does
the rest. The engine (`core/`) holds open files in a rope, colors only the
lines on screen, walks the project's names once, searches, talks to git,
signs in to lovecode and runs the agent. The agent is `love`'s own (`cli/`),
which is the server's own (`server/src/agent/`), compiled in by path, so the
editor, the terminal and the cloud work the same way.

## Build

On a Mac with Xcode and Rust:

```
editor/build.sh --open
```

It makes `editor/build/lovecode.app`. Sign-in is shared with `love`: signed in
there, signed in here.

## Where things are

- `core/src/project.rs`: one open project, what Swift calls.
- `core/src/doc.rs`: an open file. `paint.rs`: its colors.
- `core/src/work.rs`: the agent, and what it tells turned into events.
- `mac/Sources/Lovecode/`: the app. `CodeTextView.swift` draws the code.
- `mac/Sources/Lovecore/lovecore.swift` is written by `build.sh` (UniFFI).

## Keeping it light

- Swift never holds a file's text. It asks for the lines it draws, and keeps
  their layout until the text changes.
- Streamed text from the agent comes in batches, at most one per frame.
- Design mode shows pictures of the drawn screens, taken one page at a time
  with one web view; only the screen you open is a live page.
- Files over 64 MB are not opened yet.
