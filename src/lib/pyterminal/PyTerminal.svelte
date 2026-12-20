<script lang="ts">
  import { tick } from 'svelte';
  import { FitAddon, init, Terminal } from 'ghostty-web';
  import type { PythonRuntime } from '../python-runtime';
  import { attach, type Session } from './session';
  import { defaultFontFamily, defaultTheme, type TerminalTheme } from './theme';

  // A terminal *view* of a runtime that someone else owns (see python-runtime): it can be mounted, hidden or
  // replaced without losing the interpreter's namespace.
  let {
    runtime,
    showCanvas = true,
    canvasHidden = $bindable(false),
    terminalHidden = $bindable(false),
    autofocus = true,
    fontSize = 14,
    fontFamily = defaultFontFamily,
    theme,
    prompt = '>>> ',
    continuation = '... ',
  }: {
    /** The interpreter to talk to. Started if nobody has started it. */
    runtime: PythonRuntime;
    /** Show the runtime's canvas (pygame, matplotlib) next to the terminal. */
    showCanvas?: boolean;
    canvasHidden?: boolean;
    terminalHidden?: boolean;
    /** Focus the terminal when it is created. Turn off when it sits in a window the user may not be looking at. */
    autofocus?: boolean;
    fontSize?: number;
    fontFamily?: string;
    /** Colours to change; the rest of the default theme stays. Read when the terminal is created. */
    theme?: Partial<TerminalTheme>;
    prompt?: string;
    continuation?: string;
  } = $props();

  let host = $state<HTMLDivElement>();
  let canvasHost = $state<HTMLDivElement>();

  let term: Terminal | undefined;
  let session: Session | undefined;

  /** Put the cursor in the terminal (it must be visible: a display:none terminal cannot take focus). */
  export function focus() {
    term?.focus();
  }

  /** Clear the screen and scrollback; the prompt stays. */
  export function clear() {
    session?.clear();
    term?.focus();
  }

  /** Write text into the terminal as program output, as if the program had printed it. */
  export function print(text: string) {
    session?.print(text);
  }

  /** Throw the interpreter away and start a new one (fresh namespace, fresh canvas). Same as `runtime.reset()`. */
  export function reset() {
    runtime.reset().catch(() => {}); // a failed boot is reported by the fatal event
    term?.focus();
  }

  // Focus the terminal once the DOM has caught up, so typing continues where the button click left off.
  // (A terminal that is still display:none cannot take focus.)
  const refocus = () => tick().then(() => !terminalHidden && term?.focus());

  /**
   * Hide or show the canvas panel; the terminal takes the full width while it is hidden.
   * The <canvas> stays in the DOM (the worker owns it), so a running pygame loop keeps drawing, unseen.
   * Ignored when it would leave nothing on screen.
   */
  export function toggleCanvas() {
    if (!canvasHidden && terminalHidden) return;
    canvasHidden = !canvasHidden;
    refocus();
  }

  /**
   * Hide or show the terminal; the canvas is centred while it is hidden. The interpreter keeps running
   * and output still collects in the scrollback. Ignored when it would leave nothing on screen.
   */
  export function toggleTerminal() {
    if (!terminalHidden && (canvasHidden || !showCanvas)) return;
    terminalHidden = !terminalHidden;
    refocus();
  }

  async function boot(el: HTMLElement, signal: AbortSignal): Promise<() => void> {
    await init(); // loads the ghostty-vt WASM (embedded in the package)
    if (signal.aborted) return () => {};

    // Appearance and prompts are read once, here: they are creation options, not reactive.
    const t = new Terminal({
      fontSize,
      fontFamily,
      cursorBlink: true,
      theme: { ...defaultTheme, ...theme },
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el);
    fit.fit();
    fit.observeResize();
    if (autofocus) {
      t.focus();
    } else {
      // term.open() focuses the terminal by itself, and again from a setTimeout(0). Where it should not take
      // the cursor, take it back now and once more after that timer (timers run in order, ours is last).
      const unfocus = () => {
        if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      };
      unfocus();
      setTimeout(unfocus, 0);
    }

    const s = attach(t, runtime, { prompt, continuation });
    t.onData((data) => s.feed(data));
    term = t;
    session = s;

    return () => {
      term = session = undefined;
      s.dispose();
      t.dispose();
    };
  }

  $effect(() => {
    if (!host) return;
    const ctl = new AbortController();
    let dispose: (() => void) | undefined;
    boot(host, ctl.signal)
      .then((d) => (ctl.signal.aborted ? d() : (dispose = d)))
      .catch(console.error);
    return () => {
      ctl.abort();
      dispose?.();
    };
  });

  // The canvas element belongs to the interpreter (it is a new one after every reset); this only shows it.
  $effect(() => {
    if (!canvasHost) return;
    if (runtime.canvas) canvasHost.replaceChildren(runtime.canvas);
    else canvasHost.replaceChildren();
  });
</script>

<div
  class={['pyterminal', showCanvas && !canvasHidden && !terminalHidden && 'with-canvas', terminalHidden && 'canvas-only']}
>
  <div class={['term', terminalHidden && 'off']} bind:this={host}></div>
  {#if showCanvas}
    <div class={['screen', canvasHidden && 'off']} bind:this={canvasHost}></div>
  {/if}
</div>

<style>
  .pyterminal {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    height: 100%;
    padding: 12px;
    box-sizing: border-box;
  }
  .pyterminal.with-canvas {
    grid-template-columns: minmax(0, 1fr) minmax(0, 640px);
  }
  .term {
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border-radius: 8px;
    background: #0d1117;
  }
  .screen {
    min-width: 0;
    min-height: 0;
    align-self: start;
  }
  /* the <canvas> is created by the python runtime, so it is outside this component's scoped styles */
  .screen :global(canvas) {
    display: block;
    width: 100%;
    height: auto; /* keeps the aspect ratio of whatever size pygame sets */
    border-radius: 8px;
    background: #000;
    image-rendering: pixelated;
  }
  .off {
    display: none;
  }
  /* terminal hidden: one centred canvas that fits the pane both ways (object-fit keeps its aspect ratio) */
  .canvas-only {
    grid-template-rows: minmax(0, 1fr);
  }
  .canvas-only .screen {
    justify-self: center;
    align-self: stretch;
    width: 100%;
    max-width: 960px;
  }
  .canvas-only .screen :global(canvas) {
    height: 100%;
    object-fit: contain;
  }
  @media (max-width: 900px) {
    .pyterminal.with-canvas {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr) auto;
    }
  }
</style>
