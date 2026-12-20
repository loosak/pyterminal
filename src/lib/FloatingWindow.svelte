<script module lang="ts">
  // z-index of the window that was used last, shared by all windows: the one you touch comes to the front.
  let top = 50;
</script>

<script lang="ts">
  import { onMount, untrack, type Snippet } from 'svelte';

  /**
   * A window that floats over the page: drag it by the title bar, resize it from any edge or corner.
   * It does not block the page behind it (no backdrop), so a canvas stays visible and usable.
   *
   * When `open` is false it is hidden, not removed: whatever is inside keeps its state (a code editor
   * keeps its text, undo history and cursor). Size and position are remembered in localStorage.
   */
  let {
    open = $bindable(true),
    maximized = $bindable(false),
    area,
    title,
    id,
    storageKey,
    align = 'right',
    valign = 'bottom',
    dock,
    top: offsetTop = 0,
    bottom: offsetBottom = 0,
    width = 560,
    height = 400,
    minWidth = 320,
    minHeight = 200,
    children,
    footer,
  }: {
    open?: boolean;
    /** Fills `area` (the viewport when there is none). The size and position from before come back when it is turned off. */
    maximized?: boolean;
    /** What maximizing fills, e.g. the <main> under a page header, so the header stays usable. Defaults to the whole viewport. */
    area?: HTMLElement;
    title: string;
    id?: string;
    /** localStorage key for size and position; omit to not remember them. */
    storageKey?: string;
    /** Which side it first appears on, so windows do not start on top of each other. */
    align?: 'left' | 'right';
    /** Which edge it first appears at. */
    valign?: 'top' | 'bottom';
    /**
     * First appears as a footer: the full width of the viewport, flush with its bottom edge, `height` tall
     * (at most 40% of the viewport). It is still an ordinary window, so it can be moved, resized or maximized.
     */
    dock?: 'bottom';
    /** Space to keep free above its first position (e.g. a header), so it does not start under it. */
    top?: number;
    /** Space to keep free at the bottom when it first appears (e.g. a docked footer window), so it does not start on top of it. */
    bottom?: number;
    /** Size it first appears with (smaller if the viewport is). Once moved or resized, the remembered size wins. */
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    children: Snippet;
    footer?: Snippet;
  } = $props();

  type Rect = { x: number; y: number; w: number; h: number };
  type Mode = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
  const handles: Mode[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
  const MARGIN = 16;

  let rect = $state<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  let placed = $state(false); // false until the first position is known: no flash at 0,0
  let z = $state(0); // below `top` until the first raise
  const raise = () => {
    if (z < top) z = ++top;
  };
  // showing a window also brings it to the front
  $effect(() => {
    if (open) untrack(raise); // depends on `open` only: reading z here would make two windows re-raise each other forever
  });

  let gesture = $state.raw<{ mode: Mode; px: number; py: number; start: Rect }>();

  const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), Math.max(lo, hi));

  /** Keep the whole window inside the viewport, and at least minimum size (or as big as the viewport allows). */
  const fit = (r: Rect): Rect => {
    const w = clamp(r.w, Math.min(minWidth, innerWidth), innerWidth);
    const h = clamp(r.h, Math.min(minHeight, innerHeight), innerHeight);
    return { w, h, x: clamp(r.x, 0, innerWidth - w), y: clamp(r.y, 0, innerHeight - h) };
  };

  const initial = (): Rect => {
    if (dock === 'bottom') {
      const h = Math.min(height, Math.round(innerHeight * 0.4));
      return fit({ x: 0, y: innerHeight - h, w: innerWidth, h });
    }
    const w = Math.min(width, innerWidth - 2 * MARGIN);
    const h = Math.min(height, Math.round(innerHeight * 0.6));
    return fit({
      w,
      h,
      x: align === 'left' ? MARGIN : innerWidth - w - MARGIN,
      y: valign === 'top' ? offsetTop + MARGIN : Math.max(offsetTop + MARGIN, innerHeight - h - MARGIN - offsetBottom),
    });
  };

  // Only a position the person chose is remembered (`user: true`). A default is not saved, so changing a default in the
  // code takes effect for everyone who never moved the window, and records from before this rule (which stored the
  // default too) are ignored for the same reason.
  const load = (): { rect: Rect; max: boolean } | undefined => {
    if (!storageKey) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
      if (saved?.user === true && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(saved[k]))) return { rect: fit(saved), max: saved.max === true };
    } catch {
      // storage blocked or garbage in it: use the default
    }
  };

  // The box a maximized window fills. While maximized, `rect` is left alone, so it is still there to restore.
  const measure = (): Rect => {
    const a = area?.getBoundingClientRect();
    return a ? { x: a.left, y: a.top, w: a.width, h: a.height } : { x: 0, y: 0, w: innerWidth, h: innerHeight };
  };
  let bounds = $state<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  const view = $derived(maximized ? bounds : rect);

  onMount(() => {
    const saved = load();
    rect = saved?.rect ?? initial();
    if (saved) chosen = true;
    if (saved?.max) maximized = true;
    bounds = measure();
    placed = true;
  });

  // Follow the area while maximized: a page header that wraps onto two lines changes it without a window resize.
  $effect(() => {
    if (!maximized) return;
    bounds = measure();
    if (!area) return;
    const watch = new ResizeObserver(() => (bounds = measure()));
    watch.observe(area);
    return () => watch.disconnect();
  });

  let seenW = innerWidth; // viewport size at the last layout, to tell which edges the window was touching
  let seenH = innerHeight;
  let chosen = $state(false); // the person moved, resized or maximized it (a loaded record counts: it is theirs)

  const toggleMaximized = () => {
    maximized = !maximized;
    chosen = true;
  };

  // Remember the geometry, but not on every pointer move of a drag.
  $effect(() => {
    if (!placed || !storageKey || !chosen) return;
    const snapshot = JSON.stringify({ ...$state.snapshot(rect), max: maximized, user: true });
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(storageKey, snapshot);
      } catch {
        // not remembered, not fatal
      }
    }, 250);
    return () => clearTimeout(timer);
  });

  const begin = (mode: Mode) => (e: PointerEvent) => {
    if (maximized || e.button !== 0 || (mode === 'move' && (e.target as HTMLElement).closest('button'))) return;
    e.preventDefault(); // no text selection while dragging
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    gesture = { mode, px: e.clientX, py: e.clientY, start: { ...rect } };
  };

  const track = (e: PointerEvent) => {
    if (!gesture) return;
    const { mode, px, py, start } = gesture;
    const dx = e.clientX - px;
    const dy = e.clientY - py;

    if (mode === 'move') {
      const moved = fit({ ...start, x: start.x + dx, y: start.y + dy });
      if (moved.x !== rect.x || moved.y !== rect.y) chosen = true;
      rect = moved;
      return;
    }

    const minW = Math.min(minWidth, innerWidth);
    const minH = Math.min(minHeight, innerHeight);
    const next = { ...start };
    if (mode.includes('e')) next.w = clamp(start.w + dx, minW, innerWidth - start.x);
    if (mode.includes('s')) next.h = clamp(start.h + dy, minH, innerHeight - start.y);
    if (mode.includes('w')) {
      // the right edge stays where it is
      next.w = clamp(start.w - dx, minW, start.x + start.w);
      next.x = start.x + start.w - next.w;
    }
    if (mode.includes('n')) {
      next.h = clamp(start.h - dy, minH, start.y + start.h);
      next.y = start.y + start.h - next.h;
    }
    if (next.w !== rect.w || next.h !== rect.h || next.x !== rect.x || next.y !== rect.y) chosen = true;
    rect = next;
  };

  const end = () => (gesture = undefined);
</script>

<svelte:window
  onresize={() => {
    if (!placed) return;
    // A window that touches a viewport edge keeps touching it when the browser window changes size, so a footer that
    // spans the width keeps spanning it, even after it was moved or resized (as long as it still touches the edges).
    const flushL = rect.x <= 0, flushR = rect.x + rect.w >= seenW - 1, flushB = rect.y + rect.h >= seenH - 1;
    let next = { ...rect };
    if (dock && !chosen) next = initial();
    else {
      if (flushL && flushR) next = { ...next, x: 0, w: innerWidth };
      else if (flushR) next.x = innerWidth - next.w;
      if (flushB) next.y = innerHeight - next.h;
    }
    seenW = innerWidth;
    seenH = innerHeight;
    rect = fit(next);
    if (maximized) bounds = measure();
  }}
/>

<div
  {id}
  class={['window', !open && 'closed', maximized && 'maximized', gesture?.mode === 'move' && 'dragging', gesture && gesture.mode !== 'move' && 'resizing']}
  style:z-index={z}
  onpointerdowncapture={raise}
  style:visibility={placed ? undefined : 'hidden'}
  style:left="{view.x}px"
  style:top="{view.y}px"
  style:width="{view.w}px"
  style:height="{view.h}px"
  role="dialog"
  aria-label={title}
  aria-modal="false"
>
  <div class="frame">
    <div
      class="titlebar"
      role="presentation"
      onpointerdown={begin('move')}
      onpointermove={track}
      onpointerup={end}
      onpointercancel={end}
      ondblclick={(e) => {
        if (!(e.target as HTMLElement).closest('button')) toggleMaximized();
      }}
    >
      <span class="title">{title}</span>
      <button
        type="button"
        class="maximize"
        aria-label="{maximized ? 'Restore' : 'Maximize'} {title}"
        title={maximized ? 'Restore' : 'Maximize'}
        aria-pressed={maximized}
        onclick={toggleMaximized}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
          {#if maximized}
            <rect x="1.5" y="4" width="6.5" height="6.5" rx="1" />
            <path d="M4 4V2.5a1 1 0 0 1 1-1h4.5a1 1 0 0 1 1 1V7a1 1 0 0 1-1 1H8" />
          {:else}
            <rect x="1.5" y="1.5" width="9" height="9" rx="1" />
          {/if}
        </svg>
      </button>
      <button type="button" class="close" aria-label="Hide {title}" onclick={() => (open = false)}>×</button>
    </div>
    <div class="body">{@render children()}</div>
    {#if footer}<footer>{@render footer()}</footer>{/if}
  </div>

  {#if !maximized}
    {#each handles as mode (mode)}
      <div
        class="grip {mode}"
        role="presentation"
        onpointerdown={begin(mode)}
        onpointermove={track}
        onpointerup={end}
        onpointercancel={end}
      ></div>
    {/each}
  {/if}
</div>

<style>
  .window {
    position: fixed; /* no transform on this element: Monaco's suggest widget is position: fixed inside it */
    /* z-index is set inline (see raise) */
    box-sizing: border-box;
    border: 1px solid #30363d;
    border-radius: 10px;
    background: #0d1117;
    box-shadow:
      0 16px 48px #000000b3,
      0 0 0 1px #01040966;
  }
  .window.closed {
    display: none;
  }
  .window.maximized {
    border-radius: 0;
    box-shadow: none;
  }
  .window.maximized .frame {
    border-radius: 0;
  }
  .window.maximized .titlebar {
    cursor: default;
  }
  .window.dragging,
  .window.resizing {
    user-select: none;
  }
  .window.dragging {
    box-shadow:
      0 24px 64px #000000cc,
      0 0 0 1px #58a6ff55;
  }

  .frame {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: 9px;
  }

  .titlebar {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    padding: 0 6px 0 12px;
    height: 34px;
    border-bottom: 1px solid #21262d;
    background: #161b22;
    cursor: grab;
    touch-action: none;
  }
  .dragging .titlebar {
    cursor: grabbing;
  }
  .title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 12px ui-monospace, Menlo, Consolas, monospace;
    color: #8b949e;
  }
  .close,
  .maximize {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: #8b949e;
    font: 18px/1 system-ui, sans-serif;
    cursor: pointer;
  }
  .close:hover,
  .maximize:hover {
    background: #30363d;
    color: #e6edf3;
  }
  .close:focus-visible,
  .maximize:focus-visible {
    outline: 2px solid #58a6ff;
  }

  .body {
    position: relative;
    flex: 1;
    min-height: 0; /* let it shrink below its content, the editor inside follows the box */
  }

  footer {
    display: flex;
    flex: none;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    border-top: 1px solid #21262d;
    background: #161b22;
  }

  /* resize handles: thin strips on the edges, bigger squares on the corners, half outside the border */
  .grip {
    position: absolute;
    touch-action: none;
  }
  .grip.n,
  .grip.s {
    left: 10px;
    right: 10px;
    height: 8px;
    cursor: ns-resize;
  }
  .grip.e,
  .grip.w {
    top: 10px;
    bottom: 10px;
    width: 8px;
    cursor: ew-resize;
  }
  .grip.n {
    top: -4px;
  }
  .grip.s {
    bottom: -4px;
  }
  .grip.e {
    right: -4px;
  }
  .grip.w {
    left: -4px;
  }
  .grip.ne,
  .grip.nw,
  .grip.se,
  .grip.sw {
    width: 16px;
    height: 16px;
  }
  .grip.ne {
    top: -5px;
    right: -5px;
    cursor: nesw-resize;
  }
  .grip.sw {
    bottom: -5px;
    left: -5px;
    cursor: nesw-resize;
  }
  .grip.nw {
    top: -5px;
    left: -5px;
    cursor: nwse-resize;
  }
  .grip.se {
    right: -5px;
    bottom: -5px;
    cursor: nwse-resize;
  }
  /* a visible grip in the bottom right corner */
  .grip.se::after {
    content: '';
    position: absolute;
    right: 7px;
    bottom: 7px;
    width: 9px;
    height: 9px;
    background: linear-gradient(135deg, transparent 50%, #6e7681 50% 58%, transparent 58% 72%, #6e7681 72% 80%, transparent 80%);
    pointer-events: none;
  }
</style>
