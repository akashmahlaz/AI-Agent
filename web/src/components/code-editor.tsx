// The file editor: CodeMirror 6, loaded only when a file is opened. Each
// language is its own chunk, fetched on first use from @codemirror/language-data.
import { useEffect, useRef } from 'react'
import { minimalSetup } from 'codemirror'
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view'
import { Compartment, EditorState } from '@codemirror/state'
import { LanguageDescription, syntaxHighlighting, bracketMatching, indentOnInput } from '@codemirror/language'
import { indentWithTab } from '@codemirror/commands'
import { languages } from '@codemirror/language-data'
import { classHighlighter } from '@lezer/highlight'

// Colors come from the app's CSS variables, so the editor follows light and dark.
const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', backgroundColor: 'var(--background)', color: 'var(--th-token)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-gutters': { backgroundColor: 'var(--background)', color: 'var(--muted-foreground)', border: 'none' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in oklab, var(--muted) 60%, transparent)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'color-mix(in oklab, var(--primary) 25%, transparent) !important' },
})

interface Props {
  path: string
  value: string
  onChange: (value: string) => void
  onSave: () => void
}

/** One editor per open file; remount (key by path) to switch files. */
export function CodeEditor({ path, value, onChange, onSave }: Props) {
  const host = useRef<HTMLDivElement>(null)
  // Callbacks change every render; the editor reads the latest through refs.
  const change = useRef(onChange)
  const save = useRef(onSave)
  change.current = onChange
  save.current = onSave

  useEffect(() => {
    const language = new Compartment()
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          minimalSetup,
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          bracketMatching(),
          indentOnInput(),
          syntaxHighlighting(classHighlighter),
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => (save.current(), true) },
            indentWithTab,
          ]),
          language.of([]),
          theme,
          EditorView.updateListener.of((u) => u.docChanged && change.current(u.state.doc.toString())),
        ],
      }),
    })
    const desc = LanguageDescription.matchFilename(languages, path.split('/').pop() ?? path)
    let on = true
    void desc?.load().then((support) => on && view.dispatch({ effects: language.reconfigure(support) }))
    view.focus()
    return () => {
      on = false
      view.destroy()
    }
    // The document is read once per mount; edits flow out through onChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />
}
