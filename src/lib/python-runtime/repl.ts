import * as Comlink from 'comlink';
import type { PyodideInterface } from 'pyodide';
import type { PyProxy } from 'pyodide/ffi';
import glue from './repl.py?raw';
import type {
  Completions,
  PythonOptions,
  ReplApi,
  ReplEvents,
  RunResult,
  RunStatus,
} from './protocol';
import type { HostApi, HostShape } from './host';
import { cdnIndexURL, resolveBaseURL, setupPyodide, writeFiles } from './pyodide-setup';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `{'helpers.py': src, 'pkg/a.py': src, 'pkg/b.py': src}` -> module name -> its sources. */
function moduleSources(files: Record<string, string>) {
  const modules = new Map<string, string[]>();
  for (const [path, source] of Object.entries(files)) {
    if (!path.endsWith('.py')) continue;
    const name = path.replace(/^\/+/, '').split('/')[0]!.replace(/\.py$/, '');
    modules.set(name, [...(modules.get(name) ?? []), source]);
  }
  return modules;
}

// Python objects arrive as PyProxies, which cannot be sent to the main thread: convert them to plain data first.
const plain = (arg: any) => {
  if (!arg || typeof arg !== 'object' || typeof arg.toJs !== 'function') return arg;
  return arg.toJs({ dict_converter: Object.fromEntries }); // Pyodide destroys the proxy itself once the call returns
};

/** The `host` module: the shape's functions, each forwarding to the main thread and answering with a Promise. */
function buildHost(
  pyodide: PyodideInterface,
  shape: HostShape,
  remote: Comlink.Remote<HostApi>,
  path: string[] = [],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, child] of Object.entries(shape)) {
    const here = [...path, name];
    out[name] = child
      ? buildHost(pyodide, child, remote, here)
      : async (...args: unknown[]) => {
          const call = here.reduce((o: any, key) => o[key], remote) as (...a: unknown[]) => Promise<unknown>;
          const value = await call(...args.map(plain));
          // null would reach Python as `jsnull`, objects and arrays as JS proxies: hand over None, dict and list.
          return value === null || value === undefined ? undefined : pyodide.toPy(value);
        };
  }
  return out;
}

/** What the interpreter reports to the page: Comlink proxies in a worker (calls answer with a Promise), plain functions otherwise. */
export type Events = { [K in keyof ReplEvents]: (...args: Parameters<ReplEvents[K]>) => void | Promise<void> };

/** The functions defined by repl.py. */
interface ReplFns {
  run(line: string): Promise<PyProxy>;
  execute(code: string, name: string): Promise<PyProxy>;
  complete(source: string): PyProxy;
  reset(): void;
}

/**
 * Owns the Pyodide interpreter and implements `ReplApi`. It does not care where it runs: repl.worker.ts
 * exposes one over Comlink inside a Web Worker (the default), `mode: 'main'` creates one on the page's own
 * thread. Either way `events` and `hostApi` are whatever reaches the page (a Comlink proxy, or plain functions).
 */
export class Repl implements ReplApi {
  #pyodide?: PyodideInterface;
  #repl?: ReplFns;
  #interrupt?: Int32Array;
  #events?: Events;
  // Importable modules from `options.files`, see #loadImports().
  #modules = new Map<string, string[]>();

  // Calls run strictly one after the other: a `run` must never overtake `init`, and
  // PyodideConsole is not re-entrant.
  #queue: Promise<unknown> = Promise.resolve();
  // Event calls the main thread has not acknowledged yet, see #track().
  #inflight = new Set<Promise<void>>();

  /**
   * Feed it the `unhandledrejection` event of the scope it runs in. Pyodide reports its fatal errors as an
   * unhandled rejection, and the call that triggered one never answers: tell the page so it can offer a reset.
   * Any other stray rejection is only shown.
   */
  handleRejection = (e: PromiseRejectionEvent) => {
    const message = String(e.reason?.stack ?? e.reason);
    if (this.#dead()) return void this.#track(this.#events?.fatal(message));
    e.preventDefault();
    if (this.#events) this.#track(this.#events.stderr(message + '\n'));
    else console.error(message);
  };

  init(
    canvas: OffscreenCanvas | HTMLCanvasElement | null,
    events: Events,
    options: PythonOptions = {},
    interruptBuffer?: Int32Array | null,
    hostShape?: HostShape | null,
    hostApi?: HostApi | null,
  ): Promise<string> {
    return this.#serial(async () => {
      this.#events = events;

      // Packages load on demand when a line imports them (see #loadImports), so boot stays fast;
      // `options.packages` preloads. The wheels (numpy, pygame-ce, ...) are not in the npm package,
      // hence the CDN as the default place to get them from, wherever the runtime itself comes from.
      const pyodide = (this.#pyodide = await setupPyodide({
        canvas,
        packages: options.packages,
        indexURL: options.indexURL === undefined ? undefined : resolveBaseURL(options.indexURL),
        config: {
          packageBaseUrl: resolveBaseURL(options.packageBaseUrl ?? cdnIndexURL),
          env: options.env,
        },
      }));

      if (interruptBuffer) {
        pyodide.setInterruptBuffer(interruptBuffer);
        this.#interrupt = interruptBuffer;
      }

      // `files` are importable from the REPL (`import helpers`).
      writeFiles(pyodide, options.files ?? {});
      this.#modules = moduleSources(options.files ?? {});

      // Called from Python, so these must return nothing (a returned Promise would reach Python as a future).
      pyodide.registerJsModule('repl_bridge', {
        stdout: (data: string) => {
          this.#track(events.stdout(data));
        },
        stderr: (data: string) => {
          this.#track(events.stderr(data));
        },
      });

      if (hostShape && hostApi) pyodide.registerJsModule('host', buildHost(pyodide, hostShape, hostApi as unknown as Comlink.Remote<HostApi>));

      const ns = pyodide.toPy({});
      pyodide.runPython(glue, { globals: ns });
      this.#repl = {
        run: ns.get('run'),
        execute: ns.get('execute'),
        complete: ns.get('complete'),
        reset: ns.get('reset'),
      };
      return ns.get('BANNER') as string;
    });
  }

  run(line: string): Promise<RunResult> {
    return this.#serial(async () => {
      const { repl } = this.#started();
      this.#clearInterrupt();
      await this.#loadImports(line);
      return this.#result(await repl.run(line));
    });
  }

  exec(code: string, name: string): Promise<RunResult> {
    return this.#serial(async () => {
      const { repl } = this.#started();
      this.#clearInterrupt();
      await this.#loadImports(code);
      return this.#result(await repl.execute(code, name));
    });
  }

  complete(source: string): Promise<Completions> {
    return this.#serial(async () => {
      const res = this.#started().repl.complete(source);
      const [items, start] = res.toJs() as [string[], number];
      res.destroy();
      return { items, start };
    });
  }

  discardInput(): Promise<void> {
    return this.#serial(async () => this.#started().repl.reset());
  }

  // An interrupt that arrived after its call had finished must not hit the next one.
  #clearInterrupt() {
    if (this.#interrupt) Atomics.store(this.#interrupt, 0, 0);
  }

  #started() {
    if (!this.#pyodide || !this.#repl) throw new Error('init() has not finished');
    return { pyodide: this.#pyodide, repl: this.#repl };
  }

  // Load imports up front so the host can show progress. Only the given text is scanned by default,
  // so also scan any of our own modules it mentions (`import starfield` must pull in the pygame-ce
  // that starfield.py imports).
  async #loadImports(source: string) {
    const { pyodide } = this.#started();
    const scan = [source];
    for (const [name, sources] of this.#modules) {
      if (new RegExp(`\\b${escapeRegExp(name)}\\b`).test(source)) scan.push(...sources);
    }
    for (const text of scan) {
      await pyodide
        .loadPackagesFromImports(text, {
          messageCallback: (data) => this.#track(this.#events?.info(data)),
          errorCallback: (data) => this.#track(this.#events?.stderr(data + '\n')),
        })
        .catch(() => {}); // an incomplete multi-line fragment is not parseable yet
    }
  }

  #result(res: PyProxy): RunResult {
    const [status, text] = res.toJs() as [RunStatus, string];
    res.destroy();
    return { status, text };
  }

  #serial<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(async () => {
      try {
        return await task();
      } finally {
        await this.#flush();
      }
    });
    this.#queue = result.catch(() => {}); // a failed call must not block the ones after it
    return result;
  }

  // Comlink sends calls on the events proxy over a MessagePort of their own, and the browser does not
  // order messages across ports. Awaiting the call (it settles once the main thread has handled it) is
  // the only way to be sure all output is in before the reply that makes the terminal print the next prompt.
  #track(call: void | Promise<void> | undefined) {
    if (!call || typeof (call as Promise<void>).catch !== 'function') return;
    const done: Promise<void> = (call as Promise<void>).catch(() => {}).finally(() => this.#inflight.delete(done));
    this.#inflight.add(done);
  }

  async #flush() {
    while (this.#inflight.size) await Promise.all([...this.#inflight]);
  }

  // After a fatal error Pyodide replaces its public API with getters that throw, so touching one tells a
  // dead interpreter from a stray rejected promise.
  #dead() {
    if (!this.#pyodide) return false; // still booting: a failed init() rejects its own call
    try {
      void this.#pyodide.runPython;
      return false;
    } catch {
      return true;
    }
  }
}

