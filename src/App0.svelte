<script lang="ts">
  import PyTerminal from './lib/PyTerminal.svelte';
  import { python } from './lib/python';

  let terminal = $state<ReturnType<typeof PyTerminal>>();
  // The interpreter is shared (lib/python.ts), so its status is not tied to the terminal.
  const status = $derived(python.status);
  let canvasHidden = $state(false);
  let terminalHidden = $state(false);

  // Not while loading or running. After a crash the buttons come back, because reset is the way out.
  const idle = $derived(status.state === 'ready' || status.state === 'error');
</script>

<div class="app">
  <header>
    <h1>pyodide <span>on ghostty-web</span></h1>
    <div class="spacer"></div>
    <div class="status" data-state={status.state} role="status">{status.text}</div>
    <div class="actions">
      <button type="button" disabled={!idle} onclick={() => terminal?.clear()}>clear</button>
      <button type="button" disabled={!idle} onclick={() => terminal?.reset()}>reset</button>
      <!-- the last visible panel cannot be hidden -->
      <button type="button" disabled={terminalHidden && !canvasHidden} onclick={() => terminal?.toggleCanvas()}>
        {canvasHidden ? 'show' : 'hide'} canvas
      </button>
      <button type="button" disabled={canvasHidden && !terminalHidden} onclick={() => terminal?.toggleTerminal()}>
        {terminalHidden ? 'show' : 'hide'} terminal
      </button>
    </div>
  </header>

  <main>
    <PyTerminal bind:this={terminal} bind:canvasHidden bind:terminalHidden />
  </main>
</div>

<style>
  .app {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding: 10px 16px;
    border-bottom: 1px solid #21262d;
    background: #0d1117;
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  }

  h1 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: #e6edf3;
  }
  h1 span {
    font-weight: 400;
    color: #8b949e;
  }

  .spacer {
    flex: 1;
  }

  .status {
    max-width: 32ch;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 12px ui-monospace, Menlo, Consolas, monospace;
    color: #8b949e;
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
    color: #e3b341;
  }
  .status[data-state='busy'] {
    color: #58a6ff;
  }
  .status[data-state='ready'] {
    color: #7ee787;
  }
  .status[data-state='error'] {
    color: #ff7b72;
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

  .actions {
    display: flex;
    gap: 8px;
  }
  button {
    padding: 4px 12px;
    border: 1px solid #30363d;
    border-radius: 6px;
    background: #161b22;
    color: #c9d1d9;
    font: 12px ui-monospace, Menlo, Consolas, monospace;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    border-color: #8b949e;
    background: #21262d;
  }
  button:focus-visible {
    outline: 2px solid #58a6ff;
    outline-offset: 2px;
  }
  button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  main {
    min-height: 0;
  }
</style>
