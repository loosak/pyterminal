import type { PythonEvent, PythonRuntime, RunResult } from '../python-runtime';
import { LineEditor } from './lineEditor';

/** The part of a `PythonRuntime` a terminal needs. Anything shaped like this can be attached. */
export type TerminalRuntime = Pick<
  PythonRuntime,
  'banner' | 'error' | 'subscribe' | 'start' | 'run' | 'complete' | 'discardInput' | 'interrupt' | 'canInterrupt'
>;

/** Where the session draws: a ghostty `Terminal` fits, and so does a plain recorder in a test. */
export interface TerminalSink {
  write(data: string): void;
  readonly cols: number;
}

export interface SessionOptions {
  /** Primary prompt. */
  prompt?: string;
  /** Prompt for the continuation lines of a block. */
  continuation?: string;
}

export interface Session {
  /** Raw keystrokes from the terminal (`term.onData`). */
  feed(data: string): void;
  /** Clear the screen and scrollback; the prompt stays. */
  clear(): void;
  /** Write text as program output (line breaks are converted), keeping the prompt tidy. */
  print(text: string): void;
  /** Detach from the runtime. The runtime itself is left running. */
  dispose(): void;
}

const eol = (s: string) => s.replace(/\r?\n/g, '\r\n');
const RED = '\x1b[31m';
const DIM = '\x1b[2m';

/**
 * Connects a terminal to an interpreter: a `>>>` prompt with editing and completion, results and tracebacks,
 * and the output of code started from elsewhere (`runtime.exec`, e.g. from a code editor).
 *
 * The interpreter is not owned by the session. It subscribes to a runtime that may already be running, with a
 * namespace worth keeping, and leaves it running when it is disposed, so a terminal can be mounted, hidden or
 * replaced at will. No DOM and no Svelte in here.
 */
export function attach(term: TerminalSink, runtime: TerminalRuntime, options: SessionOptions = {}): Session {
  const ps1 = options.prompt ?? '>>> ';
  const ps2 = options.continuation ?? '... ';
  let disposed = false;

  // Tracks whether the cursor is at column 0, so the prompt never lands on top of output like print('x', end='').
  let atLineStart = true;
  const emit = (text: string, sgr = '') => {
    if (!text) return;
    term.write(sgr ? sgr + text + '\x1b[0m' : text);
    atLineStart = text.endsWith('\n');
  };

  // Code run from elsewhere writes to this terminal too. While it runs, the prompt steps aside and comes back
  // afterwards with whatever was typed so far.
  let execActive = false;
  let pendingPrompt: string | undefined; // a prompt that became due while the exec was running

  const editor = new LineEditor(
    {
      write: (data) => term.write(data),
      submit: (line) => void run(line),
      interrupt: () => void runtime.discardInput().catch(() => {}),
      complete: (source) => runtime.complete(source),
    },
    () => term.cols,
  );

  const showPrompt = (ps: string) => {
    if (execActive) pendingPrompt = ps;
    else editor.prompt(ps);
  };

  function showResult(res: RunResult) {
    if (res.status === 'error') emit(eol(res.text.trimEnd()) + '\r\n', RED);
    else if (res.status === 'result') emit(eol(res.text) + '\r\n');
    if (!atLineStart) emit('\r\n');
  }

  let running = 0;
  async function run(line: string) {
    running++;
    try {
      const res = await runtime.run(line);
      if (disposed) return;
      showResult(res);
      showPrompt(res.status === 'incomplete' ? ps2 : ps1);
    } catch {
      // The interpreter was reset or died: the restart / fatal event has already updated the screen.
    } finally {
      running--;
    }
  }

  function showBanner(banner: string) {
    term.write('\x1b[2K\r' + eol(banner) + '\r\n');
    atLineStart = true;
    editor.prompt(ps1);
  }

  function showLoading() {
    execActive = false;
    pendingPrompt = undefined;
    editor.lock();
    term.write('\x1b[H\x1b[2J\x1b[3JLoading Pyodide…');
    atLineStart = true;
  }

  function showCrash(message: string) {
    execActive = false;
    pendingPrompt = undefined;
    if (editor.suspend()) atLineStart = true; // take the prompt away, nothing will answer it
    editor.lock();
    if (!atLineStart) emit('\r\n');
    emit(eol(message.trimEnd()) + '\r\n', RED);
    emit('The interpreter stopped. Use reset to start a new one.\r\n', DIM);
  }

  const onEvent = (e: PythonEvent) => {
    switch (e.type) {
      case 'stdout':
        emit(eol(e.data));
        break;
      case 'stderr':
        emit(eol(e.data), RED);
        break;
      case 'info': // package download progress
        emit(eol(e.data) + '\r\n', DIM);
        break;
      case 'ready':
        showBanner(e.banner);
        break;
      case 'restart':
        showLoading();
        break;
      case 'fatal':
        showCrash(e.message);
        break;
      case 'exec-start':
        execActive = true;
        if (editor.suspend()) atLineStart = true;
        break;
      case 'exec-end': {
        execActive = false;
        if (!atLineStart && e.result.status === 'error') emit('\r\n');
        showResult(e.result);
        const ps = pendingPrompt;
        pendingPrompt = undefined;
        if (ps !== undefined) editor.prompt(ps);
        else editor.resume();
        break;
      }
    }
  };

  // Subscribe first, then look at where the runtime stands: it may already be running.
  const unsubscribe = runtime.subscribe(onEvent);
  if (runtime.error !== undefined) showCrash(runtime.error);
  else if (runtime.banner !== undefined) showBanner(runtime.banner);
  else term.write('Loading Pyodide…');
  runtime.start().catch(() => {}); // boots it if nobody has; a failure arrives as the fatal event

  return {
    feed(data) {
      // Ctrl-C while code runs stops it (when that does not cost the namespace); at the prompt it is the editor's.
      if (data === '\x03' && runtime.canInterrupt && (running > 0 || execActive)) runtime.interrupt();
      else editor.feed(data);
    },
    clear: () => editor.clear(),
    print: (text) => emit(eol(text)),
    dispose() {
      disposed = true;
      unsubscribe();
    },
  };
}
