# pyterminal

Python in the browser, with a code editor, a terminal and a canvas: [Pyodide](https://pyodide.org) in a Web Worker, a
[Monaco](https://microsoft.github.io/monaco-editor/) editor, a [ghostty-web](https://github.com/coder/ghostty-web) terminal and
[pygame-ce](https://pyga.me) drawing to an `OffscreenCanvas`. Svelte 5, Vite, TypeScript, bun.

The interpreter runs in a worker, so a `while True` never freezes the page, and it can be stopped.

## Run it

```bash
bun install
bun dev          # http://localhost:5173
bun run build    # -> dist/
bun run preview
bun run check    # svelte-check + tsc
```

The version in `package.json` is shown in the page header (`vX.Y.Z`). Bump it with every change.

`dev` and `build` first copy the Pyodide runtime from `node_modules` into `public/pyodide/` (`scripts/copy-pyodide.mjs`), so it is
served from your own origin. Package wheels (numpy, pygame-ce, ...) are downloaded from jsDelivr when first imported.

## The page

The canvas fills the window under the header. Everything else is a floating window you can drag, resize from any edge or corner,
maximize (button, or double-click the title bar) and hide with the toggles in the header:

| window | |
| --- | --- |
| **editor** | `editor.py` in Monaco, with Python highlighting and completion from the live interpreter. `run` or <kbd>Ctrl</kbd>+<kbd>Enter</kbd> |
| **terminal** | a `>>>` prompt: history, line editing, Tab completion, syntax-highlighted input |
| **console** | what programs print, and their tracebacks. Starts as a footer along the bottom edge; a dot on its toggle means new output while it was hidden |

Editor, terminal and console share **one interpreter and one namespace**: define `x` in the editor and use it at the prompt.
Output of programs started from the editor also appears in the terminal. Window positions, sizes and visibility are remembered
(only what you chose; a window you never moved follows the default and the window size). Header buttons: `run`, `stop`, `reset`
(a fresh interpreter and canvas).

## Stop

`stop` (or <kbd>Ctrl</kbd>+<kbd>C</kbd> in the terminal) interrupts running code. On a cross-origin isolated page it raises
`KeyboardInterrupt` and keeps your variables; otherwise it can only restart the interpreter (the tooltip says which). Isolation needs
two response headers, which `vite` and `vite preview` already send:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

**Configure the same two on whatever hosts `dist/`.** Code blocked in one native call (`time.sleep`, a huge numpy operation) stops
when the call returns; code that swallows `KeyboardInterrupt` needs a second press, which restarts.

## Python can use the page: `host`

The worker has no `window`, `document`, `localStorage` or clipboard, so the `host` module forwards calls to the page:

```python
from host import clipboard, storage, alert, confirm, prompt, download, page

await clipboard.write('copied')
await storage.set('score', '42')        # localStorage under a "py." prefix
download('out.txt', 'hello')            # text or bytes
await alert('done')
```

Calls return awaitables (top-level `await` works in the editor and at the prompt). Add your own functions or turn it off with the `host`
option; see [`src/lib/python-runtime/README.md`](src/lib/python-runtime/README.md).

## Demo

`src/demos/*.py` are written into the interpreter's filesystem at boot, so they can be imported: `import starfield` at the prompt
runs a pygame starfield on the canvas. The first import downloads pygame-ce.

The editor starts with a small 2D-canvas example (`pyodide_js.canvas.getCanvas2D()`).

## Code layout

| path | role |
| --- | --- |
| `src/App.svelte` | the page: header, canvas, the three windows |
| `src/lib/python.ts` | this app's interpreter: `createPython({ indexURL, files: demos })`, shared by every component |
| `src/lib/python-runtime/` | **package**: Pyodide in a worker behind a reactive object, Comlink RPC, interrupt, `host` bridge. [README](src/lib/python-runtime/README.md) |
| `src/lib/pyterminal/` | **package**: ghostty-web terminal view of a runtime, plus the framework-free `attach()` session. [README](src/lib/pyterminal/README.md) |
| `src/lib/FloatingWindow.svelte` | draggable, resizable, maximizable window |
| `src/lib/CodeEditor.svelte`, `monaco.ts` | lazily loaded Monaco with a lean feature set, a dark theme and live completion |
| `src/demos/` | Python modules importable from the REPL |
| `scripts/copy-pyodide.mjs` | copies the Pyodide runtime into `public/pyodide/` |

The two packages have no dependency on the app and can be copied to another project (`python-runtime` needs `comlink` and `pyodide`;
`pyterminal` needs `ghostty-web` and `python-runtime`).

```ts
import { createPython } from './lib/python-runtime';
export const python = createPython();

await python.run('x = 40');                       // one REPL line
await python.exec('print(x + 2)', 'main.py');     // a whole program, same namespace
python.status.state;                               // 'loading' | 'ready' | 'busy' | 'error' (reactive)
python.interrupt();                                // stop what is running
```

```svelte
<PyTerminal runtime={python} />
```

## Limits

- No `input()` and no audio in the worker (pygame sound is not available).
- Code running a long native call cannot be interrupted until it returns; without cross-origin isolation, stop restarts the interpreter.
- Windows are moved and resized with mouse or touch only, not the keyboard.
- Needs a browser with module workers, `OffscreenCanvas` and WebAssembly (current Chrome, Edge, Firefox, Safari).
- The first use of a package (numpy, pygame-ce) needs network access to jsDelivr unless you mirror the wheels (`packageBaseUrl`).

blalalal