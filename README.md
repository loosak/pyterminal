# pyterminal

Python REPL in the browser: [ghostty-web](https://github.com/coder/ghostty-web) terminal on top of a
[Pyodide](https://pyodide.org) console that runs in a Web Worker, so the UI never blocks.

```bash
bun create vite pyterminal --template svelte-ts
cd pyterminal
bun i ghostty-web pyodide comlink
bun dev
```

## Layout

| File | Role |
| --- | --- |
| `src/lib/python-runtime/` | The interpreter as an independent package (worker, RPC, reactive `createPython()`); see its [README](src/lib/python-runtime/README.md) |
| `src/lib/python.ts` | This app's instance: `python = createPython({ indexURL, files: src/demos/*.py })`, shared by every component |
| `src/lib/PyTerminal.svelte` | Terminal *view* of `python`: ghostty-web + `LineEditor`, shows the canvas |
| `src/lib/lineEditor.ts` | Readline for a raw terminal: editing, history, wrap-aware redraw, Tab completion |
| `src/lib/highlight.ts` | Regex Python highlighter (ANSI) for the input line |
| `src/demos/*.py` | Written into the worker's filesystem at boot, so `import starfield` works at the prompt |
| `scripts/copy-pyodide.mjs` | Copies the Pyodide runtime into `public/pyodide/` (runs before `dev` and `build`) |

## Shared interpreter

The Pyodide worker is not owned by the terminal: `python` (`src/lib/python.ts`) is one instance for the whole
page, so other components can run code in the same namespace (`__main__`) as the prompt.

```ts
import { python } from './lib/python';

await python.run('x = 40');                      // one REPL line, as typed at >>>
const r = await python.exec('print(x + 2)', 'main.py'); // a whole program; top-level await works
await python.complete('pri');                    // { items: ['print('], start: 0 }
python.status.state                              // 'loading' | 'ready' | 'busy' | 'error' (reactive)
```

A minimal code editor:

```svelte
<script lang="ts">
  import { python } from './lib/python';
  let code = $state('import math\nprint(math.pi * x)');
  const run = () => python.exec(code, 'editor.py').catch(() => {}); // rejects only on reset / crash
</script>

<textarea bind:value={code}></textarea>
<button onclick={run} disabled={python.status.state !== 'ready'}>run</button>
```

- Output of `exec` goes to the terminal like any other output. While it runs, the prompt steps aside and
  comes back afterwards with whatever was typed so far.
- The interpreter boots on first use; the terminal is only a view of it. It can be unmounted and mounted again
  (it shows the banner and a prompt) without losing variables or the canvas.
- The canvas is created by `python` and handed to the worker once; components only put the element in the page
  (`PyTerminal` does this in its `.screen` slot).
- Calls, options, errors (`PythonStopped`) and the worker RPC are documented in the package README.

## Demo

```python
>>> import starfield
>>> await starfield.main(10)   # 10 seconds on the canvas, then back to the prompt
```

The REPL handles one input at a time, so a demo should be bounded (or return on its own);
`await asyncio.sleep(0)` each frame is what lets the browser draw.

## Notes

- The Pyodide runtime (`pyodide.asm.mjs`, wasm, stdlib, lock file) is served from `/pyodide/` on your own
  origin, so nothing depends on a cross-origin `import()` from a CDN. Only wheels (numpy, pygame-ce, ...)
  are fetched from jsDelivr (`packageBaseUrl`); offline, `import numpy` fails with a readable error and the
  REPL keeps working.
- Packages load on first `import` (e.g. `import numpy`); progress is printed dimmed in the terminal.
- matplotlib uses the Agg backend in the worker (no `document`).
- pygame draws to an `OffscreenCanvas` transferred to the worker (see the package README for the DOM shim).
  DOM keyboard/mouse events do not reach it; forward them from the main thread if a demo needs input.
- No audio in the worker (there is no `AudioContext` there).
- Code that is already running cannot be interrupted (that needs `SharedArrayBuffer` + COOP/COEP);
  keystrokes typed meanwhile are queued and replayed.
- `input()` is not wired up.

blalal