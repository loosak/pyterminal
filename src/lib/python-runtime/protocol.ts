import type { HostApi, HostShape } from './host';

export type RunStatus = 'incomplete' | 'ok' | 'result' | 'error';

/** State of the interpreter (see python.svelte.ts), for a header or status bar. */
export interface PythonStatus {
  state: 'loading' | 'ready' | 'busy' | 'error';
  text: string;
}

/**
 * Everything that configures an interpreter. Plain data, so it crosses to the worker as is.
 * Every field is optional; `createPython()` with no options boots a bare Pyodide from the CDN.
 */
export interface PythonOptions {
  /**
   * Where the interpreter runs. `'worker'` (default): in a Web Worker, so the page never blocks and
   * `interrupt()` can stop running code. `'main'`: on the page's own thread, for code that needs a real
   * DOM (pygame with the real canvas, input events, audio): it blocks the page while Python runs and a
   * running program cannot be interrupted from the UI. The API is the same either way.
   */
  mode?: 'worker' | 'main';
  /**
   * Where the Pyodide runtime (pyodide.asm.mjs, .wasm, stdlib, lock file) is fetched from.
   * Absolute URL, or a path such as `/pyodide/` (resolved against the worker's own URL).
   * Default: the jsDelivr copy of the same version as the installed `pyodide` package.
   * Serving it from your own origin avoids a cross-origin `import()` that some networks block.
   */
  indexURL?: string;
  /**
   * Where package wheels (numpy, pygame-ce, ...) are fetched from. The npm package ships the
   * runtime but not the wheels, so the default is always the jsDelivr copy, whatever `indexURL` is.
   * Set it to your own mirror, or to `indexURL` when that is a complete Pyodide distribution.
   */
  packageBaseUrl?: string;
  /**
   * Packages to download while booting. Default: none. Anything a line or program imports is
   * loaded on demand anyway (with `info` events for the progress), so this only makes boot slower
   * in exchange for faster first use.
   */
  packages?: string[];
  /**
   * Files written to the interpreter's working directory (`/home/pyodide`) before the first line
   * runs: path -> text. `.py` files are importable (`{'helpers.py': '...'}` -> `import helpers`),
   * and importing one also loads the packages *it* imports. Nested paths (`'pkg/mod.py'`) work.
   */
  files?: Record<string, string>;
  /** Environment variables for the interpreter (`os.environ`). `MPLBACKEND=AGG` is set unless you override it. */
  env?: Record<string, string>;
  /**
   * The canvas pygame draws to, `{ width, height }` in pixels (default 640x480), or `false` for
   * none. With a canvas, `python.canvas` is the element to put in the page.
   */
  canvas?: false | { width?: number; height?: number };
  /**
   * What Python may ask the page to do, as the `host` module (clipboard, localStorage, alert, downloads, ...).
   * Default: `browserHost` (see host.ts). `false` leaves the module out. Unlike the rest of the options this holds
   * functions, so it stays on the main thread; only its shape is sent to the worker.
   */
  host?: HostApi | false;
}

export interface RunResult {
  status: RunStatus;
  /** Result repr or formatted traceback; empty for 'ok' and 'incomplete'. */
  text: string;
}

export interface Completions {
  items: string[];
  /** Code-point index in the source where the completed word starts. */
  start: number;
}

/**
 * The worker's side of the RPC (exposed with Comlink, see repl.worker.ts).
 * Calls are executed one after the other, in the order they were made.
 */
export interface ReplApi {
  /** Boot Pyodide. Resolves with the banner once the REPL accepts input. */
  init(
    canvas: OffscreenCanvas | null,
    events: ReplEvents,
    options: PythonOptions,
    /** Shared memory the main thread writes `2` to in order to raise KeyboardInterrupt (only when cross-origin isolated). */
    interruptBuffer?: Int32Array | null,
    /** The names in the `host` module, and the main-thread object that answers them (a Comlink proxy). */
    hostShape?: HostShape | null,
    hostApi?: HostApi | null,
  ): Promise<string>;
  /** Run one line typed at the prompt (PyodideConsole: multi-line blocks, result echo). */
  run(line: string): Promise<RunResult>;
  /**
   * Run a whole program in the same namespace as the REPL (`__main__`), e.g. the contents of an editor.
   * Top-level `await` works. Resolves with status 'ok', or 'error' and the formatted traceback.
   * `name` is the file name shown in tracebacks.
   */
  exec(code: string, name: string): Promise<RunResult>;
  complete(source: string): Promise<Completions>;
  /** Drop a half-typed multi-line block (Ctrl-C). */
  discardInput(): Promise<void>;
}

/**
 * The main thread's side: callbacks the worker invokes while it works.
 * They are passed to `init` as a Comlink proxy.
 */
export interface ReplEvents {
  stdout(data: string): void;
  stderr(data: string): void;
  /** Package download progress. */
  info(data: string): void;
  /** The interpreter died (Pyodide fatal error). The call that triggered it never answers. */
  fatal(message: string): void;
}

/** What `subscribe()` listeners receive. */
export type PythonEvent =
  | { type: 'stdout' | 'stderr' | 'info'; data: string }
  /** The interpreter finished booting (the first time, and again after every reset). */
  | { type: 'ready'; banner: string }
  /** `reset()` threw the interpreter away; a new one is booting. Anything shown for the old one is stale. */
  | { type: 'restart' }
  /** The interpreter died. Calls in flight reject; `reset()` is the way out. */
  | { type: 'fatal'; message: string }
  /** `exec()` is about to run / has finished, so a terminal can step aside from its prompt. */
  | { type: 'exec-start'; name: string }
  | { type: 'exec-end'; name: string; result: RunResult };
