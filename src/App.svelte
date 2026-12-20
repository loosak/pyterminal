<script lang="ts">
  import { onMount, tick } from 'svelte';
  import CodeEditor from './lib/CodeEditor.svelte';
  import FloatingWindow from './lib/FloatingWindow.svelte';
  import { python } from './lib/python';

  // Draws on the canvas with the browser's 2D API, so it works without downloading pygame-ce.
  // For pygame:  import starfield  /  await starfield.main(10)
  const sample = `import math
import pyodide_js

cv = pyodide_js.canvas.getCanvas2D()
ctx = cv.getContext('2d')
ctx.fillStyle = '#000'
ctx.fillRect(0, 0, cv.width, cv.height)

N = 64
for i in range(N):
    a = i / N * 6 * math.pi
    r = 12 + i * 3.4
    ctx.fillStyle = f'hsl({i * 360 / N}, 85%, 60%)'
    ctx.fillRect(cv.width / 2 + r * math.cos(a) - 7, cv.height / 2 + r * math.sin(a) - 7, 14, 14)

print('drew', N, 'squares')
`;

  let code = $state(sample);
  let lines = $state<{ err: boolean; text: string }[]>([]);
  let canvasHost = $state<HTMLDivElement>();
  let log = $state<HTMLPreElement>();
  let stage = $state<HTMLElement>(); // what a maximized window fills: everything under the header, so the header toggles stay usable

  // First placements of the windows (px): the console is a footer along the bottom edge, the others start clear of it and of the header.
  const HEADER = 44;
  const FOOTER = 220;

  // Two toggles in the header, both remembered across reloads.
  const remembered = (key: string, fallback = true) => {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? fallback : saved !== '0';
    } catch {
      return fallback;
    }
  };
  const remember = (key: string, on: boolean) => {
    try {
      localStorage.setItem(key, on ? '1' : '0');
    } catch {
      // not remembered, not fatal
    }
  };

  // The editor lives in a floating window.
  const startOpen = remembered('pyterminal.editor.open');
  let open = $state(startOpen);
  let opened = $state(startOpen); // Monaco is a few MB: it is only fetched once the window has been shown
  let editor = $state<ReturnType<typeof CodeEditor>>();

  // The terminal is another window (hidden until asked for). Both it and the editor use the one interpreter.
  const startTermOpen = remembered('pyterminal.terminal.open', false);
  let termOpen = $state(startTermOpen);
  let termOpened = $state(startTermOpen); // the terminal code (ghostty-web, with its WASM) loads on first show
  let terminal = $state<{ focus(): void }>();
  // PyTerminal reads this when it has finished setting itself up, which on first show is after the toggle
  // handler has returned: so ask for the focus beforehand. Off at page load, a remembered window must not take it.
  let focusTerminal = $state(false);

  // What the program prints (and its tracebacks) goes to the console window.
  let consoleOpen = $state(remembered('pyterminal.console.open'));
  let unread = $state(false); // output arrived while the console was hidden

  $effect(() => {
    if (open) opened = true;
    remember('pyterminal.editor.open', open);
  });
  $effect(() => {
    if (termOpen) termOpened = true;
    remember('pyterminal.terminal.open', termOpen);
  });
  $effect(() => {
    if (consoleOpen) unread = false;
    remember('pyterminal.console.open', consoleOpen);
  });

  const toggle = async () => {
    open = !open;
    if (open) {
      opened = true;
      await tick();
      editor?.focus();
    }
  };

  const toggleTerminal = async () => {
    termOpen = !termOpen;
    if (termOpen) {
      focusTerminal = true;
      termOpened = true;
      await tick();
      terminal?.focus(); // already mounted: take the cursor now
    }
  };

  const status = $derived(python.status);
  const ready = $derived(status.state === 'ready');
  // Not while loading or running. After a crash reset comes back, because it is the way out.
  const idle = $derived(ready || status.state === 'error');

  const write = (text: string, err: boolean) => {
    if (!consoleOpen) unread = true;
    const last = lines.at(-1);
    if (last && last.err === err) last.text += text;
    else lines.push({ err, text });
  };

  onMount(() => {
    // The interpreter boots on first use. Nothing else on this page uses it, so start it here,
    // otherwise the status stays on "loading" and the button never enables.
    python.start().catch(() => {}); // a crash shows up in python.status

    // Without a terminal on the page, this is where the output goes.
    return python.subscribe((e) => {
      if (e.type === 'stdout') write(e.data, false);
      else if (e.type === 'stderr') write(e.data, true);
      else if (e.type === 'restart') lines = [];
    });
  });

  // The canvas element belongs to the interpreter (a new one after every reset); this only shows it.
  $effect(() => {
    if (!canvasHost) return;
    if (python.canvas) canvasHost.replaceChildren(python.canvas);
    else canvasHost.replaceChildren();
  });

  // Keep the newest output in view. A hidden console (display: none) cannot scroll, so showing it scrolls it too.
  $effect(() => {
    void lines.length;
    void lines.at(-1)?.text;
    if (consoleOpen && log) log.scrollTop = log.scrollHeight;
  });

  const run = async () => {
    if (!ready) return;
    lines = [];
    try {
      const result = await python.exec(code, 'editor.py');
      if (result.status === 'error') write(result.text, true); // a Python exception is a result, not a rejection
    } catch {
      // rejects only when the interpreter is reset or crashes
    }
  };
</script>

<div class="app">
  <header>
    <h1>pyodide <span>editor</span></h1>
    <span class="version" title="pyterminal version {__APP_VERSION__}">v{__APP_VERSION__}</span>
    <div class="spacer"></div>
    <div class="status" data-state={status.state} role="status">{status.text}</div>
    <button type="button" class={['toggle', open && 'on']} aria-pressed={open} aria-controls="editor-window" onclick={toggle}>
      editor
    </button>
    <button type="button" class={['toggle', termOpen && 'on']} aria-pressed={termOpen} aria-controls="terminal-window" onclick={toggleTerminal}>
      terminal
    </button>
    <button type="button" class={['toggle', consoleOpen && 'on']} aria-pressed={consoleOpen} aria-controls="console-window" onclick={() => (consoleOpen = !consoleOpen)}>
      console{#if unread}<span class="dot" role="img" aria-label="new output"></span>{/if}
    </button>
    <button type="button" class="run" disabled={!ready} onclick={run}>run</button>
    <button
      type="button"
      class="stop"
      disabled={status.state !== 'busy'}
      title={python.canInterrupt ? 'Stop the running code (KeyboardInterrupt). If it ignores that, press again to restart the interpreter.' : 'Stop the running code by restarting the interpreter (this page is not cross-origin isolated, so the namespace is lost)'}
      onclick={() => python.interrupt()}>stop</button>
    <button type="button" disabled={!idle} onclick={() => python.reset().catch(() => {})}>reset</button>
  </header>

  <main bind:this={stage}>
    <div class="screen" bind:this={canvasHost}></div>
  </main>

  <!-- inside .app so it gets the page's CSS variables; it is position: fixed, so it takes no space in the grid -->
  <FloatingWindow
    id="editor-window"
    title="editor.py"
    area={stage}
    top={HEADER}
    bottom={FOOTER}
    width={520}
    bind:open
    storageKey="pyterminal.editor.window"
    minWidth={300}
    minHeight={180}
  >
    {#if opened}<CodeEditor bind:this={editor} bind:value={code} onrun={run} />{/if}
    {#snippet footer()}
      <button type="button" class="run" disabled={!ready} onclick={run}>run</button>
      <button
        type="button"
        class="stop"
        disabled={status.state !== 'busy'}
        title={python.canInterrupt ? 'Stop the running code (KeyboardInterrupt)' : 'Stop the running code by restarting the interpreter (this page is not cross-origin isolated, so the namespace is lost)'}
        onclick={() => python.interrupt()}>stop</button>
        <span class="hint"><kbd>ctrl</kbd> + <kbd>enter</kbd></span>
    {/snippet}
  </FloatingWindow>

  <!-- first placements: console is the footer, editor bottom right above it, terminal top left under the header -->
  <FloatingWindow
    id="console-window"
    title="console"
    area={stage}
    dock="bottom"
    height={FOOTER}
    bind:open={consoleOpen}
    storageKey="pyterminal.console.window"
    minWidth={260}
    minHeight={120}
  >
    <pre class="console" bind:this={log} role="log" aria-live="polite">{#if lines.length === 0}<span class="placeholder">output appears here</span>{:else}{#each lines as line}<span class={[line.err && 'err']}>{line.text}</span>{/each}{/if}</pre>
  </FloatingWindow>

  <FloatingWindow
    id="terminal-window"
    title="python"
    area={stage}
    align="left"
    valign="top"
    top={HEADER}
    width={520}
    bind:open={termOpen}
    storageKey="pyterminal.terminal.window"
    minWidth={320}
    minHeight={200}
  >
    {#if termOpened}
      {#await import('./lib/pyterminal')}
        <p class="loading">loading terminal…</p>
      {:then { PyTerminal }}
        <PyTerminal bind:this={terminal} runtime={python} showCanvas={false} autofocus={focusTerminal} />
      {:catch}
        <p class="loading">the terminal failed to load</p>
      {/await}
    {/if}
  </FloatingWindow>
</div>

<style>
  .app {
    --bg: #010409;
    --panel: #0d1117;
    --raised: #161b22;
    --line: #21262d;
    --line-strong: #30363d;
    --text: #e6edf3;
    --text-soft: #c9d1d9;
    --muted: #8b949e;
    --faint: #6e7681;
    --accent: #58a6ff;
    --ok: #7ee787;
    --warn: #e3b341;
    --bad: #ff7b72;
    --mono: ui-monospace, Menlo, Consolas, monospace;

    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
    color: var(--text);
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--line);
    background: var(--panel);
  }
  h1 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  h1 span {
    font-weight: 400;
    color: var(--muted);
  }
  .spacer {
    flex: 1;
  }

  .version {
    color: var(--text-dim, #8b949e);
    font: 11px/1 var(--mono);
    white-space: nowrap;
  }
  .status {
    max-width: 32ch;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 12px var(--mono);
    color: var(--muted);
  }
  .status::before {
    content: '';
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 8px;
    border-radius: 50%;
    background: currentColor;
  }
  .status[data-state='loading'] {
    color: var(--warn);
  }
  .status[data-state='busy'] {
    color: var(--accent);
  }
  .status[data-state='ready'] {
    color: var(--ok);
  }
  .status[data-state='error'] {
    color: var(--bad);
  }
  .status[data-state='loading']::before,
  .status[data-state='busy']::before {
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .status::before {
      animation: none !important;
    }
  }

  button {
    padding: 4px 12px;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    background: var(--raised);
    color: var(--text-soft);
    font: 12px var(--mono);
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    border-color: var(--muted);
    background: var(--line);
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .stop:not(:disabled) {
    border-color: #f85149;
    color: #ff7b72;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }

  /* the canvas takes the whole window below the header; the windows float over it */
  main {
    position: relative;
    min-height: 0;
    overflow: hidden;
  }

  /* the <canvas> is created by the python runtime, so it is outside this component's scoped styles */
  .screen {
    position: absolute;
    inset: 0;
    background: #000;
  }
  .screen :global(canvas) {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain; /* scales up to the window and keeps the aspect ratio of whatever size pygame sets */
    image-rendering: pixelated;
  }

  .toggle.on {
    border-color: var(--accent);
    background: #58a6ff1f;
    color: var(--accent);
  }
  .run {
    padding: 5px 18px;
    border-color: #2ea043;
    background: #238636;
    color: #fff;
    font-weight: 600;
  }
  .run:hover:not(:disabled) {
    border-color: #3fb950;
    background: #2ea043;
  }
  .hint {
    font: 12px var(--mono);
    color: var(--faint);
  }
  kbd {
    padding: 1px 5px;
    border: 1px solid var(--line-strong);
    border-radius: 4px;
    background: var(--raised);
    font: inherit;
    color: var(--muted);
  }

  /* fills the window body, whatever size the window is resized to; scrolls inside */
  .console {
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 10px 14px;
    overflow: auto;
    background: var(--panel);
    color: var(--text-soft);
    font: 12.5px/1.5 var(--mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .loading {
    margin: 0;
    padding: 12px;
    font: 12px var(--mono);
    color: var(--faint);
  }
  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    border-radius: 50%;
    background: var(--warn);
    vertical-align: middle;
  }
  .err {
    color: var(--bad);
  }
  .placeholder {
    color: var(--faint);
  }
</style>
