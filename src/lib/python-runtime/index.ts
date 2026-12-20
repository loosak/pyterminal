/**
 * python-runtime: a Pyodide interpreter in a Web Worker, as a reactive Svelte 5 object.
 *
 * This is the main-thread entry point. It does not import `pyodide` (only the worker does, via
 * repl.worker.ts), so it adds almost nothing to the page's own bundle.
 */
export { createPython, PythonRuntime, PythonStopped } from './python.svelte';
export type {
  Completions,
  PythonEvent,
  PythonOptions,
  PythonStatus,
  RunResult,
  RunStatus,
} from './protocol';
export { browserHost, STORAGE_PREFIX } from './host';
export type { HostApi, HostFn } from './host';
