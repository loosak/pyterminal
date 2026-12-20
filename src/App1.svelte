<script lang="ts">
  import { onMount } from 'svelte';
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

  const status = $derived(python.status);
  const ready = $derived(status.state === 'ready');
  // Not while loading or running. After a crash reset comes back, because it is the way out.
  const idle = $derived(ready || status.state === 'error');

  const write = (text: string, err: boolean) => {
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

  // Keep the newest output in view.
  $effect(() => {
    void lines.length;
    void lines.at(-1)?.text;
    if (log) log.scrollTop = log.scrollHeight;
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

  const onkeydown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      run();
    }
  };
</script>

<div class="app">
  <header>
    <h1>pyodide <span>editor</span></h1>
    <div class="spacer"></div>
    <div class="status" data-state={status.state} role="status">{status.text}</div>
    <button type="button" disabled={!idle} onclick={() => python.reset().catch(() => {})}>reset</button>
  </header>

  <main>
    <div class="screen" bind:this={canvasHost}></div>

    <textarea
      bind:value={code}
      {onkeydown}
      rows="16"
      spellcheck="false"
      autocapitalize="off"
      autocomplete="off"
      aria-label="Python code"
    ></textarea>

    <div class="bar">
      <button type="button" class="run" disabled={!ready} onclick={run}>run</button>
      <span class="hint"><kbd>ctrl</kbd> + <kbd>enter</kbd></span>
    </div>

    <pre class="output" bind:this={log} role="log" aria-live="polite">{#if lines.length === 0}<span class="placeholder">output appears here</span>{:else}{#each lines as line}<span class:err={line.err}>{line.text}</span>{/each}{/if}</pre>
  </main>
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
    grid-template-rows: auto 1fr;
    min-height: 100%;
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
  button:focus-visible,
  textarea:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }

  main {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(640px, 100%);
    margin: 0 auto;
    padding: 20px 16px 40px;
  }

  /* the <canvas> is created by the python runtime, so it is outside this component's scoped styles */
  .screen {
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: #000;
  }
  .screen :global(canvas) {
    display: block;
    width: 100%;
    height: auto; /* keeps the aspect ratio of whatever size pygame sets */
    image-rendering: pixelated;
  }

  textarea {
    box-sizing: border-box;
    width: 100%;
    padding: 12px;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    font: 13px/1.5 var(--mono);
    tab-size: 4;
    resize: vertical;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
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

  .output {
    box-sizing: border-box;
    min-height: 5.5em;
    max-height: 240px;
    margin: 0;
    padding: 12px;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text-soft);
    font: 12.5px/1.5 var(--mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .err {
    color: var(--bad);
  }
  .placeholder {
    color: var(--faint);
  }
</style>