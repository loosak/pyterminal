# python-runtime

```ts
import { createPython } from './python-runtime';

const python = createPython();                      // Pyodide in a Web Worker; boots on first use
await python.run('x = 40');                         // one REPL line, as typed at >>>
const r = await python.exec('print(x + 2)', 'a.py');   // a whole program, same namespace
// r = { status: 'ok', text: '' }; stdout arrives via python.subscribe(e => ...)
python.status.state;                                // 'loading' | 'ready' | 'busy' | 'error'   (reactive in Svelte)
python.interrupt();                                 // stop what is running
```

Main thread instead of the worker (the alternative, for pygame with a real canvas, DOM events, audio):

```ts
const python = createPython({ mode: 'main' });      // same API; the page blocks while Python runs, no real interrupt()
```

Without any runtime object, for when you want a plain `PyodideInterface` (same local-runtime / packages / canvas options):

```ts
import { setupPyodide } from './python-runtime/pyodide';   // imports `pyodide`; the main entry does not

const pyodide = await setupPyodide({ indexURL: '/pyodide/', packages: ['numpy'], canvas: document.querySelector('canvas') });
pyodide.runPython('import numpy as np; print(np.arange(3))');   // runs on the main thread: it blocks the page while it runs
```

A [Pyodide](https://pyodide.org) interpreter in a Web Worker, as a reactive Svelte 5 object. One instance
can be shared by any number of components (terminal, code editor, variable inspector, ...): they all see the
same namespace (`__main__`), and the UI never blocks.

Self-contained: nothing in this folder imports from the rest of the app, so it can be copied into another
Vite + Svelte 5 project as is.

## Use it

Needs `svelte` (5), `comlink` and `pyodide` in the host project, and Vite (the worker is started with
`new Worker(new URL('./repl.worker.ts', import.meta.url))` and `repl.py` is loaded with `?raw`).

```bash
bun i comlink pyodide      # svelte and vite are already there
cp -r python-runtime src/lib/
```

```ts
// src/lib/python.ts: one instance per page, owned by a module and not by a component
import { createPython } from './python-runtime';

export const python = createPython({
  files: { 'helpers.py': 'def double(x):\n    return x * 2\n' },   // importable: `import helpers`
});
if (import.meta.hot) import.meta.hot.dispose(() => python.dispose());
```

```ts
import { python } from './lib/python';

await python.run('x = 40');                              // one REPL line, as typed at >>>
const r = await python.exec('print(x + 2)', 'main.py');  // a whole program; top-level await works
// r = { status: 'ok' | 'error', text: '' | formatted traceback }, file name and source line included
await python.complete('pri');                            // { items: ['print('], start: 0 }

python.status.state     // 'loading' | 'ready' | 'busy' | 'error'   (reactive)
python.canvas           // the pygame canvas element               (reactive: a new one after reset)
const off = python.subscribe((e) => { /* stdout, stderr, info, ready, restart, fatal, exec-start, exec-end */ });
python.reset();         // fresh interpreter: namespace, canvas, running code
python.dispose();       // stop the worker for good
```

```svelte
<script lang="ts">
  import { onMount } from 'svelte';
  import { python } from './lib/python';

  let code = $state('x = 21\nimport helpers\nprint(helpers.double(x))');
  let output = $state('');

  onMount(() => {
    // The interpreter boots on first use. Start it here if nothing else on the page does
    // (a terminal does), otherwise the status stays on "loading" and the button never enables.
    python.start().catch(() => {}); // a crash shows up in python.status

    // Without a terminal on the page, this is where the output goes.
    return python.subscribe((e) => {
      if (e.type === 'stdout' || e.type === 'stderr') output += e.data;
    });
  });

  const run = async () => {
    output = '';
    try {
      const result = await python.exec(code, 'editor.py');
      if (result.status === 'error') output += result.text; // a Python exception is a result, not a rejection
    } catch {
      // rejects only when the interpreter is reset or crashes
    }
  };
</script>

<textarea bind:value={code} rows="8" spellcheck="false"></textarea>
<button onclick={run} disabled={python.status.state !== 'ready'}>run</button>
{python.status.text}
<pre>{output}</pre>
```

## Options

`createPython(options)`, all optional and plain data (they are sent to the worker):

| Option | Default | |
| --- | --- | --- |
| `indexURL` | jsDelivr, same version as the `pyodide` package | Where the runtime (`pyodide.asm.mjs`, wasm, stdlib, lock file) comes from. Absolute URL or a path like `/pyodide/` |
| `packageBaseUrl` | jsDelivr, same version | Where wheels (numpy, pygame-ce, ...) come from. The npm package does not ship them, so this stays on the CDN even when `indexURL` is your own origin; point it at a mirror, or at `indexURL` if that is a full Pyodide distribution |
| `packages` | `[]` | Preloaded while booting. Imports are loaded on demand anyway, with `info` events for progress |
| `files` | `{}` | `path -> text`, written to `/home/pyodide`. `.py` files are importable, and importing one loads the packages it imports. Nested paths work (`'pkg/mod.py'`) |
| `env` | `{ MPLBACKEND: 'AGG' }` | Environment variables (`os.environ`); `AGG` is needed because the default matplotlib backend wants a `document` |
| `mode` | `'worker'` | `'worker'`: Web Worker, UI never blocks, `interrupt()` works. `'main'`: the page's own thread, see below |
| `canvas` | `{ width: 640, height: 480 }` | Size of the pygame canvas, or `false` for none (then `python.canvas` stays `null`) |

To serve the runtime from your own origin (avoids a cross-origin `import()` that some networks block), copy
`pyodide.asm.mjs`, `pyodide.asm.wasm`, `python_stdlib.zip` and `pyodide-lock.json` from
`node_modules/pyodide/` into `public/pyodide/` and pass `indexURL: '/pyodide/'` (with a base path:
`` `${import.meta.env.BASE_URL}pyodide/` ``).

## Worker or main thread

The Web Worker is the default and the right choice for almost everything. `mode: 'main'` runs the same
interpreter (same `run` / `exec` / `complete` / `subscribe` / `host` API, so terminal and editor work with either)
on the page's own thread, for code that needs the real DOM: pygame events and audio, `from js import document`,
libraries that want `window`. The price:

- the page freezes while Python runs (a `while True` loop hangs the tab), `canInterrupt` is `false`, and `interrupt()`
  can only reset the interpreter (reachable only from async code that yields);
- `python.canvas` is handed to pygame as the element itself, not as an `OffscreenCanvas`;
- the `pyodide` package is loaded lazily, as its own chunk, only when a main-mode runtime boots.

Both modes share one implementation (`repl.ts`); `repl.worker.ts` is only the Comlink wrapper around it.
`setupPyodide()` (`python-runtime/pyodide`) is the shared boot helper and works in either place.

## Behaviour

- The interpreter boots on first use (`start()`, or any call; call `start()` early to boot eagerly). Until then
  `status` reads `loading`, and nothing touches the DOM or `Worker`, so importing is safe during SSR.
- Calls run one at a time, in call order, also across components. A call that is cut short by `reset()`,
  `dispose()` or a crash rejects with `PythonStopped` (`reason: 'reset' | 'crashed'`) instead of hanging.
  A Python exception is not a rejection: `exec` and `run` resolve with `status: 'error'` and the traceback.
- `exec` emits `exec-start` / `exec-end` around the program, which lets a terminal step aside from its prompt.
- Each `createPython()` is an independent interpreter (own worker, own namespace, own canvas).
- Not supported: `input()`, audio, and DOM
  input events on the canvas (a worker has no DOM; forward them from the main thread if a demo needs them).

## Files

| File | Runs in | Role |
| --- | --- | --- |
| `index.ts` | main thread | Public API: `createPython`, `PythonRuntime`, `PythonStopped`, types |
| `python.svelte.ts` | main thread | `PythonRuntime`: owns the worker and canvas, serializes calls, reactive `status` / `canvas` |
| `protocol.ts` | both | Types only: `PythonOptions`, the RPC contract (`ReplApi`, `ReplEvents`), `PythonEvent`, results |
| `repl.worker.ts` | worker | `ReplWorker` class, exposed with [Comlink](https://github.com/GoogleChromeLabs/comlink) |
| `pyodide-setup.ts` | both | `setupPyodide()` (main thread or worker; also `python-runtime/pyodide`), the worker DOM shim for pygame, `writeFiles()` |
| `repl.py` | worker | `PyodideConsole` glue, loaded with `?raw` into a private namespace so `__main__` stays clean |

Only `repl.worker.ts` and `pyodide-setup.ts` import `pyodide`, and `index.ts` does not import either, so the main bundle does not contain it.
`setupPyodide` is the same code in both places: in a worker it installs the SDL page shim and forces matplotlib's Agg backend; on the main
thread it takes an ordinary `<canvas>` as is and leaves matplotlib alone.

## Worker RPC

Only `python.svelte.ts` talks to the worker:

```ts
const api = Comlink.wrap<ReplApi>(worker);
const banner = await api.init(canvas, Comlink.proxy(events), options); // events: stdout / stderr / info / fatal
const { status, text } = await api.run('1 + 1');
const { status, text } = await api.exec(source, 'main.py');
```

- Output while a call runs comes back through `events`. Comlink sends those calls over a `MessagePort` of their
  own and browsers do not order messages across ports, so the worker waits until the main thread has handled
  every event before it answers the call (`#track` / `#flush`). Without that, output can arrive after the
  prompt.
- A Pyodide fatal error never answers the call that caused it; the worker reports it with `events.fatal`, and
  the runtime rejects the calls in flight.
- pygame draws to an `OffscreenCanvas` transferred to the worker. Emscripten's SDL backend expects a page, so
  `pyodide-setup.ts` installs a tiny `screen`/`document` shim (only when there is a canvas, and after Pyodide
  has loaded): the screen size, `#canvas` lookup, `canvas.style`, `getBoundingClientRect`, `document.title`.

## Stopping running code

`python.interrupt()` stops the `run` / `exec` call that is in progress (`'idle'` if none).

- On a **cross-origin isolated** page (`python.canInterrupt === true`) it raises `KeyboardInterrupt` in the running code. The call ends with an
  error result (a traceback), and the namespace is kept. Code blocked in a native call (`time.sleep`, one long numpy operation) stops when that returns.
  Code that swallows `KeyboardInterrupt` can be stopped by calling `interrupt()` again, which restarts the interpreter.
- Without isolation there is no way to reach into a busy worker, so `interrupt()` calls `reset()`: the code stops, the namespace is lost,
  and the stopped call rejects with `PythonStopped`.

Isolation needs two response headers on the page (and its worker): `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp`. `vite.config.ts` sets them for `vite` and `vite preview`; a static host has to be configured.
Everything the page loads from another origin must then allow it (jsDelivr does, so the CDN wheels still work).

## Page APIs from Python: the `host` module

Python runs in a worker, so it has no `window`, `document`, `localStorage` or clipboard (`from js import navigator` is the
worker's navigator). The `host` module forwards a fixed set of calls to the main thread:

```python
from host import clipboard, storage, alert, confirm, prompt, download, page

await clipboard.write('copied')           # system clipboard (the page must be focused; the browser may ask)
text = await clipboard.read()
await storage.set('score', '42')          # localStorage, under the "py." prefix; strings only
await storage.get('score')                # '42', or None
await storage.keys(); await storage.remove('score'); await storage.clear()
await alert('hi'); ok = await confirm('sure?'); name = await prompt('name?', 'bob')
download('out.txt', 'text')               # or bytes: download('img.png', data, 'image/png')
(await page())['language']                # {'url', 'title', 'language', 'languages', 'touch'}
```

Every call answers with a Promise, so `await` it where you need the result (top-level `await` works at the prompt and in `exec`);
without `await` the call still happens. Arguments are plain data (str, numbers, bool, None, list, dict, bytes); results come back
as `None`, `str`, `list`, `dict`. A refusal from the browser is an exception at the `await`.

The set is `browserHost` in `host.ts`. Replace or extend it with the `host` option; the functions run on the main thread, so they
can reach your app:

```ts
createPython({ host: { ...browserHost, app: { setTitle: (t: string) => (document.title = t) } } });  // from host import app
createPython({ host: false });                                                                      // no bridge
```

