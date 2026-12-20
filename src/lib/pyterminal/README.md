# pyterminal

A [ghostty-web](https://github.com/coder/ghostty-web) terminal for a `python-runtime` interpreter, as a Svelte 5
component. It is a *view*: it does not own the interpreter, so it can be mounted, hidden or replaced without losing
the namespace, and code started elsewhere (`python.exec`, e.g. from an editor) shows up in it too.

```svelte
<script>
  import { PyTerminal } from './lib/pyterminal';
  import { python } from './lib/python'; // createPython({ ... }) from ./python-runtime
</script>

<div style="height: 400px"><PyTerminal runtime={python} /></div>
```

Needs `ghostty-web` and the sibling `python-runtime` directory. The component fills its parent's height.

## Props

| prop | default | |
| --- | --- | --- |
| `runtime` | required | The `PythonRuntime`. Started if nobody has started it. |
| `showCanvas` | `true` | Show the runtime's canvas (pygame, matplotlib) beside the terminal. |
| `canvasHidden`, `terminalHidden` | `false` | `$bindable`. Hide either panel; never both. |
| `autofocus` | `true` | Take the cursor when created. Turn off inside a window that may not be visible. |
| `fontSize`, `fontFamily` | 14, monospace stack | Read when the terminal is created. |
| `theme` | | Colours to change over `defaultTheme` (a ghostty `ITheme`). Read when created. |
| `prompt`, `continuation` | `'>>> '`, `'... '` | |

Ctrl-C while code is running calls `runtime.interrupt()`, but only when that keeps the namespace (`runtime.canInterrupt`); at the prompt it drops the half-typed block, as before.

## Methods (via `bind:this`)

`focus()`, `clear()`, `print(text)`, `reset()` (new interpreter), `toggleCanvas()`, `toggleTerminal()`.

## Without Svelte

`attach(sink, runtime, options)` in `session.ts` is the whole runtime-to-terminal logic: prompt, editing and
completion (`LineEditor`), results, tracebacks, output of code run from elsewhere. It needs only
`{ write(data), cols }` as the sink and anything shaped like `TerminalRuntime`, so it can drive another terminal
emulator or be tested with a fake runtime and a recorder. Returns `{ feed, clear, print, dispose }`.

## Files

| | |
| --- | --- |
| `PyTerminal.svelte` | the component: ghostty setup, fit, focus, canvas panel |
| `session.ts` | runtime <-> terminal logic, no DOM, no Svelte |
| `lineEditor.ts`, `highlight.ts` | readline-style input with history, Python highlighting, Tab completion |
| `theme.ts` | default theme and font |
| `index.ts` | exports |
