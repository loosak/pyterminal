/**
 * A Python interpreter (Pyodide in a Web Worker) as a reactive object.
 *
 *   import { createPython } from './python-runtime';
 *
 *   export const python = createPython({ files: { 'helpers.py': '...' } });  // one per page, usually
 *
 *   await python.run('x = 40');                 // one REPL line (PyodideConsole semantics)
 *   await python.exec('print(x + 2)', 'a.py');  // a whole program, same namespace; top-level await works
 *   python.status.state                         // 'loading' | 'ready' | 'busy' | 'error' (reactive)
 *   python.subscribe((e) => ...)                // stdout / stderr / info / ready / restart / fatal / exec-*
 *   python.reset()                              // throw the interpreter away, start a fresh one
 *
 * The object is owned by the module that creates it, not by a component, so several components
 * (a terminal, a code editor, a variable inspector, ...) can share one namespace (`__main__`).
 *
 * The interpreter boots on first use (`start()`, or any call). Calls run one at a time, in call
 * order. A call that is cut short by `reset()` or a crash rejects with `PythonStopped` instead of
 * hanging.
 *
 * Nothing here touches the DOM or `Worker` until the first call, so importing it is safe during SSR.
 * Svelte 5 is needed for the `$state` fields; this file is compiled by vite-plugin-svelte (.svelte.ts).
 */
import * as Comlink from 'comlink';
import { browserHost, hostShape, type HostApi } from './host';
import type { Repl } from './repl';
import type {
  Completions,
  PythonEvent,
  PythonOptions,
  PythonStatus,
  ReplApi,
  ReplEvents,
  RunResult,
} from './protocol';

/** How long a call may take before the status says "running…", so quick lines do not flicker. */
const BUSY_DELAY_MS = 150;

/** A call was cut short because the interpreter was reset (`reason: 'reset'`) or died (`'crashed'`). */
export class PythonStopped extends Error {
  override name = 'PythonStopped';
  constructor(
    message: string,
    readonly reason: 'reset' | 'crashed',
  ) {
    super(message);
  }
}

interface Session {
  /** Ends the worker (or, on the main thread, just lets go of the interpreter). */
  close(): void;
  api: Pick<ReplApi, 'run' | 'exec' | 'complete' | 'discardInput'>;
  /** Resolves with the banner once the interpreter accepts input. */
  ready: Promise<string>;
  /** Rejects when this interpreter is replaced or dies, so no call waits for an answer that will not come. */
  gone: Promise<never>;
  stop(error: PythonStopped): void;
}

const describe = (err: unknown) => String((err as Error)?.stack ?? err);

export class PythonRuntime {
  /** State of the interpreter, for a header or status bar. */
  status = $state<PythonStatus>({ state: 'loading', text: 'loading pyodide…' });

  /**
   * The canvas pygame draws to (it is handed to the worker as an OffscreenCanvas, so it can only
   * be created here, once per interpreter). Put it in the page wherever it should be shown; it is
   * a new element after every `reset()`, which is why this is reactive. `null` before the first
   * call, and always with `canvas: false`.
   */
  canvas = $state.raw<HTMLCanvasElement | null>(null);

  readonly #options: PythonOptions;
  #session?: Session;
  #banner?: string;
  #error?: string;
  #chain: Promise<unknown> = Promise.resolve();
  #busyTimer?: ReturnType<typeof setTimeout>;
  #running = 0; // run/exec calls in progress
  #interrupted = false; // an interrupt was sent and the running code has not ended yet
  #interruptBuffer?: Int32Array;
  #listeners = new Set<(event: PythonEvent) => void>();

  constructor(options: PythonOptions = {}) {
    this.#options = options;
  }

  /** The REPL banner, once the current interpreter has booted. */
  get banner() {
    return this.#banner;
  }

  /** Why the current interpreter died, if it did. */
  get error() {
    return this.#error;
  }

  /** Boot the interpreter if that has not happened yet. Resolves with the banner. */
  async start(): Promise<string> {
    return this.#current().ready;
  }

  /** Run one line, as typed at a `>>>` prompt: multi-line blocks, result echo (`status: 'result'`). */
  run(line: string): Promise<RunResult> {
    return this.#call(true, (s) => s.api.run(line));
  }

  /**
   * Run a whole program in the REPL's namespace; what it defines is visible at the prompt and the
   * other way round. Resolves with status 'ok', or 'error' and the formatted traceback (a Python
   * exception is a result, not a rejection). `name` is the file name shown in tracebacks.
   *
   * Listeners get `exec-start` / `exec-end` around it, which lets a terminal step aside.
   */
  exec(code: string, name = '<editor>'): Promise<RunResult> {
    return this.#call(true, async (s) => {
      this.#emit({ type: 'exec-start', name });
      const result = await s.api.exec(code, name);
      this.#emit({ type: 'exec-end', name, result });
      return result;
    });
  }

  /** Completions for the text before the cursor, from the live namespace. */
  complete(source: string): Promise<Completions> {
    return this.#call(false, (s) => s.api.complete(source));
  }

  /** Forget a half-typed multi-line block (Ctrl-C at the prompt). */
  discardInput(): Promise<void> {
    return this.#call(false, (s) => s.api.discardInput());
  }

  /**
   * True when `interrupt()` can stop running code without losing the namespace. That needs shared memory,
   * i.e. a cross-origin isolated page (`Cross-Origin-Opener-Policy: same-origin` and
   * `Cross-Origin-Embedder-Policy: require-corp`). Without it `interrupt()` restarts the interpreter instead.
   */
  get canInterrupt() {
    return (
      this.#options.mode !== 'main' && typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true
    );
  }

  /**
   * Stop the code that is running (`run` / `exec`). With `canInterrupt` it raises KeyboardInterrupt in it, so the
   * call ends with an error result and the namespace stays; code that is blocked in a native call (time.sleep, a big
   * numpy operation) stops when that returns. Otherwise the interpreter is reset, which also stops it but loses
   * everything. Does nothing when nothing is running.
   *
   * Some code ignores KeyboardInterrupt (a bare `except:`, an asyncio task that swallows it). Calling this a second
   * time while the first interrupt has had no effect restarts the interpreter, as the last resort.
   */
  interrupt(): 'interrupted' | 'restarted' | 'idle' {
    if (this.#running === 0 || !this.#session) return 'idle';
    if (this.#interruptBuffer && !this.#interrupted) {
      this.#interrupted = true;
      Atomics.store(this.#interruptBuffer, 0, 2); // SIGINT
      return 'interrupted';
    }
    this.reset().catch(() => {});
    return 'restarted';
  }

  /**
   * Throw the interpreter away (namespace, canvas, running code) and boot a fresh one. Also the way
   * out of a crash. Calls still in flight reject with `PythonStopped`.
   */
  reset(): Promise<string> {
    const old = this.#session;
    this.#session = undefined; // from here on, whatever the old interpreter reports is ignored
    old?.stop(new PythonStopped('The interpreter was reset', 'reset'));
    old?.close();
    clearTimeout(this.#busyTimer);
    this.#running = 0;
    this.#interrupted = false;
    this.#banner = undefined;
    this.#error = undefined;
    this.#emit({ type: 'restart' });
    return this.start();
  }

  /** Listen to everything the interpreter does. Returns the function that stops listening. */
  subscribe(listener: (event: PythonEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /**
   * Stop the worker for good: pending calls reject, listeners are dropped. Call it when the owner
   * goes away (`import.meta.hot.dispose`, a page teardown); the object boots a new interpreter if
   * it is used again.
   */
  dispose() {
    this.#session?.stop(new PythonStopped('The runtime was disposed', 'reset'));
    this.#session?.close();
    this.#session = undefined;
    this.#running = 0;
    this.#banner = undefined;
    this.#error = undefined;
    this.#listeners.clear();
    clearTimeout(this.#busyTimer);
  }

  #current(): Session {
    if (this.#error !== undefined) throw new PythonStopped(this.#error, 'crashed');
    return this.#session ?? this.#spawn();
  }

  #spawn(): Session {
    const { canvas: canvasOption, host: hostOption, mode, ...plainOptions } = this.#options; // functions cannot be sent
    const host: HostApi | undefined = hostOption === false ? undefined : (hostOption ?? browserHost);
    let canvas: HTMLCanvasElement | null = null;
    if (canvasOption !== false) {
      canvas = document.createElement('canvas');
      canvas.width = canvasOption?.width ?? 640;
      canvas.height = canvasOption?.height ?? 480;
    }
    this.#interruptBuffer = this.canInterrupt ? new Int32Array(new SharedArrayBuffer(4)) : undefined;
    const inWorker = mode !== 'main';
    const worker = inWorker ? new Worker(new URL('./repl.worker.ts', import.meta.url), { type: 'module' }) : undefined;

    let stop!: (error: PythonStopped) => void;
    const gone = new Promise<never>((_, reject) => (stop = reject));
    gone.catch(() => {}); // only the races below are meant to see it
    const session = { gone, stop } as Session;
    // Main-thread mode loads the interpreter code (and `pyodide`) only when asked for.
    let local: Promise<Repl> | undefined;
    let remote: Comlink.Remote<ReplApi> | undefined;
    if (worker) {
      remote = Comlink.wrap<ReplApi>(worker);
      session.api = remote;
      session.close = () => worker.terminate();
    } else {
      let rejection: ((e: PromiseRejectionEvent) => void) | undefined;
      local = import('./repl').then(({ Repl }) => {
        const repl = new Repl();
        rejection = (e) => {
          if (this.#session === session) repl.handleRejection(e);
        };
        window.addEventListener('unhandledrejection', rejection);
        return repl;
      });
      local.catch(() => {});
      const via = <K extends keyof ReplApi>(name: K) => (async (...args: unknown[]) => {
        const repl = await local!;
        return (repl[name] as (...a: unknown[]) => unknown)(...args);
      }) as ReplApi[K];
      session.api = { run: via('run'), exec: via('exec'), complete: via('complete'), discardInput: via('discardInput') };
      session.close = () => void local!.then(() => rejection && window.removeEventListener('unhandledrejection', rejection));
    }

    this.#session = session;
    this.#banner = undefined;
    this.#error = undefined;
    this.canvas = canvas;
    this.#set('loading', 'loading pyodide…');

    // Wraps a callback so that it does nothing once this interpreter has been replaced.
    const current =
      <A extends unknown[]>(fn: (...args: A) => void) =>
      (...args: A) => {
        if (this.#session === session) fn(...args);
      };

    // What the worker calls while it works. Passed to init() as a proxy.
    const events: ReplEvents = {
      stdout: current((data: string) => this.#emit({ type: 'stdout', data })),
      stderr: current((data: string) => this.#emit({ type: 'stderr', data })),
      info: current((data: string) => {
        // package download progress
        if (this.#error !== undefined) return;
        clearTimeout(this.#busyTimer);
        this.#set(this.status.state === 'loading' ? 'loading' : 'busy', data.trim());
        this.#emit({ type: 'info', data });
      }),
      fatal: current((message: string) => this.#fail(message)),
    };
    if (worker) worker.onerror = current((e: ErrorEvent) => this.#fail(e.message || 'worker error'));

    // OffscreenCanvas lets pygame draw from inside the worker.
    // On the main thread the interpreter gets the element itself and plain functions.
    const init = remote
      ? (() => {
          const offscreen = canvas?.transferControlToOffscreen() ?? null;
          return remote.init(
            offscreen ? Comlink.transfer(offscreen, [offscreen]) : null,
            Comlink.proxy(events),
            plainOptions,
            this.#interruptBuffer ?? null,
            host ? hostShape(host) : null,
            host ? Comlink.proxy(host) : null,
          );
        })()
      : local!.then((repl) =>
          repl.init(canvas, events, plainOptions, null, host ? hostShape(host) : null, host ?? null),
        );
    session.ready = Promise.race([init, gone]).then(
      (banner) => {
        if (this.#session === session) {
          this.#banner = banner;
          this.#set('ready', 'ready');
          this.#emit({ type: 'ready', banner });
        }
        return banner;
      },
      (err) => {
        if (this.#session === session && !(err instanceof PythonStopped)) this.#fail(describe(err));
        throw err;
      },
    );
    session.ready.catch(() => {}); // callers that care await it themselves
    return session;
  }

  // A crash can be reported by several routes (the fatal event, a rejected call, the worker's error
  // event), so only the first one counts.
  #fail(message: string) {
    const session = this.#session;
    if (!session || this.#error !== undefined) return;
    this.#error = message;
    clearTimeout(this.#busyTimer);
    this.#set('error', 'error');
    this.#emit({ type: 'fatal', message });
    session.stop(new PythonStopped(message, 'crashed'));
  }

  // Calls reach the worker one at a time, in call order. The worker queues them too, but doing it
  // here means `exec-start` / `exec-end` are emitted exactly when the call starts and ends.
  #call<T>(busy: boolean, task: (session: Session) => Promise<T>): Promise<T> {
    let session: Session;
    try {
      session = this.#current();
    } catch (err) {
      return Promise.reject(err);
    }
    const result = this.#chain.then(async () => {
      if (this.#session !== session) throw new PythonStopped('The interpreter was reset', 'reset');
      await session.ready;
      return Promise.race([busy ? this.#busy(session, task) : task(session), session.gone]);
    });
    this.#chain = result.catch(() => {}); // a failed call must not block the ones after it
    return result;
  }

  async #busy<T>(session: Session, task: (session: Session) => Promise<T>): Promise<T> {
    clearTimeout(this.#busyTimer);
    this.#busyTimer = setTimeout(() => this.#set('busy', 'running…'), BUSY_DELAY_MS);
    this.#running++;
    try {
      return await task(session);
    } finally {
      if (this.#session === session) {
        this.#running = Math.max(0, this.#running - 1);
        if (this.#running === 0) this.#interrupted = false;
        clearTimeout(this.#busyTimer);
        if (this.#error === undefined) this.#set('ready', 'ready');
      }
    }
  }

  #set(state: PythonStatus['state'], text: string) {
    this.status = { state, text };
  }

  #emit(event: PythonEvent) {
    for (const listener of [...this.#listeners]) {
      try {
        listener(event);
      } catch (err) {
        console.error(err); // one bad listener must not starve the others
      }
    }
  }
}

/** A new interpreter. Nothing starts until it is first used. */
export const createPython = (options?: PythonOptions) => new PythonRuntime(options);
