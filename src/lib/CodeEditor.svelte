<script lang="ts">
  import { onMount } from 'svelte';
  import type { editor } from 'monaco-editor/editor/editor.api.js';
  import { python } from './python';

  let {
    value = $bindable(''),
    onrun,
  }: {
    value?: string;
    /** Ctrl/Cmd + Enter inside the editor. */
    onrun?: () => void;
  } = $props();

  let host = $state<HTMLDivElement>();
  let area = $state<HTMLTextAreaElement>(); // the fallback
  let instance = $state.raw<editor.IStandaloneCodeEditor>();
  let failed = $state(false);
  let wantFocus = false;

  /** Put the cursor in the editor. Works before Monaco has finished loading: it is focused when it appears. */
  export function focus() {
    if (instance) instance.focus();
    else if (failed) area?.focus();
    else wantFocus = true;
  }

  onMount(() => {
    let stopped = false;
    let cleanup = () => {};

    // Monaco is a few MB: it is fetched when the editor is first shown, not with the page.
    import('./monaco').then(
      ({ monaco, registerPythonCompletion }) => {
        if (stopped || !host) return;

        const model = monaco.editor.createModel(value, 'python');
        const ed = monaco.editor.create(host, {
          model,
          theme: 'pyterminal',
          automaticLayout: true, // follows the host when it is resized
          minimap: { enabled: false },
          fontSize: 13,
          lineHeight: 20,
          fontFamily: "ui-monospace, Menlo, Consolas, 'Liberation Mono', monospace",
          tabSize: 4,
          insertSpaces: true,
          scrollBeyondLastLine: false,
          renderLineHighlight: 'line',
          padding: { top: 10, bottom: 10 },
          ariaLabel: 'Python code',
          fixedOverflowWidgets: true, // suggestions may leave the rounded, clipped host
          overviewRulerLanes: 0,
        });
        const completion = registerPythonCompletion(python);
        const change = ed.onDidChangeModelContent(() => (value = ed.getValue()));
        ed.addAction({
          id: 'pyterminal.run',
          label: 'Run',
          keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
          run: () => onrun?.(),
        });

        instance = ed;
        if (wantFocus) ed.focus();
        cleanup = () => {
          instance = undefined;
          change.dispose();
          completion.dispose();
          ed.dispose();
          model.dispose();
        };
      },
      (error) => {
        // Offline, or the chunk is gone after a deploy: fall back to a plain textarea.
        console.error('Monaco failed to load', error);
        failed = true;
        if (wantFocus) queueMicrotask(() => area?.focus());
      },
    );

    return () => {
      stopped = true;
      cleanup();
    };
  });

  // The parent assigned a new value (not typing): put it in the editor.
  $effect(() => {
    if (instance && value !== instance.getValue()) instance.setValue(value);
  });

  const onkeydown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onrun?.();
    }
  };
</script>

{#if failed}
  <textarea bind:this={area} bind:value {onkeydown} spellcheck="false" aria-label="Python code"></textarea>
{:else}
  <div class="editor" bind:this={host}>
    {#if !instance}<span class="loading">loading editor…</span>{/if}
  </div>
{/if}

<style>
  /* Fills whatever box it is put in; the box decides the size (and draws the frame). */
  .editor,
  textarea {
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    margin: 0;
    border: 0;
    background: #0d1117;
  }
  .editor {
    position: relative;
    overflow: hidden;
  }
  .loading {
    position: absolute;
    inset: 12px;
    font: 12px ui-monospace, Menlo, Consolas, monospace;
    color: #6e7681;
  }
  textarea {
    display: block;
    padding: 12px;
    color: #e6edf3;
    font: 13px/1.5 ui-monospace, Menlo, Consolas, monospace;
    tab-size: 4;
    resize: none;
  }
  textarea:focus-visible {
    outline: none;
  }
</style>
