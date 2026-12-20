/**
 * Worker side only: boots Pyodide. Never import this from the main thread, it pulls in `pyodide`
 * (the main-thread API is in ./index.ts and does not depend on it).
 */
import { loadPyodide, version, type PyodideConfig, type PyodideInterface } from 'pyodide';

/** Runtime and wheels come from the jsDelivr copy of the same Pyodide version as the npm package. */
export const cdnIndexURL = `https://cdn.jsdelivr.net/pyodide/v${version}/full/`;

/** Working directory of the interpreter; `files` are written here. */
export const HOME = '/home/pyodide';

/**
 * Make `url` absolute, against the worker's own URL, and end it with a slash. It must be absolute:
 * with a relative path Vite's dev server rewrites the `import()` that loadPyodide does.
 */
export const resolveBaseURL = (url: string) => {
  const abs = new URL(url, self.location.href).href;
  return abs.endsWith('/') ? abs : abs + '/';
};

export interface SetupOptions {
  /** Packages to download while Pyodide boots. Default: none. */
  packages?: string[];
  /**
   * OffscreenCanvas for pygame. Create it on the main thread with
   * `canvas.transferControlToOffscreen()` and post it to the worker.
   * Default: none (no DOM lookup, so this is safe in a web worker).
   */
  canvas?: OffscreenCanvas | null;
  /** Where the runtime is fetched from (absolute URL). Default: jsDelivr. */
  indexURL?: string;
  /** Any other `loadPyodide` option, for example `{ stdin }`. */
  config?: Omit<PyodideConfig, 'indexURL' | 'packages'>;
}

/**
 * Emscripten's SDL backend assumes a page. In a worker it would crash on:
 *   - the global `screen`                       (SDL_VideoInit: "screen is not defined")
 *   - `document.querySelector('#canvas')`       (canvas lookup for size and event targets)
 *   - `canvas.style` / `getBoundingClientRect`  (SDL reads and sets the CSS size)
 *   - `document.addEventListener(...)`          (Browser.init, on the first draw)
 *   - `document.title`                          (pygame.display.set_caption)
 * so provide exactly those, and nothing else. This runs after `loadPyodide()` resolved, so Pyodide's
 * own environment detection (page vs worker) has already happened and still sees a worker.
 * Input events do not reach the canvas: a worker has no DOM, forward them from the main thread.
 */
function shimWorkerDom(canvas: OffscreenCanvas) {
  const g = globalThis as Record<string, unknown>;
  const c = canvas as OffscreenCanvas & Record<string, unknown>;

  c.id = 'canvas'; // Pyodide warns when the SDL canvas has another id
  c.style = { setProperty() {}, removeProperty() {} };
  c.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: c.width,
    bottom: c.height,
    width: c.width,
    height: c.height,
  });

  g.screen ??= {
    width: 1920,
    height: 1080,
    availWidth: 1920,
    availHeight: 1080,
    colorDepth: 24,
    pixelDepth: 24,
  };
  g.document ??= {
    title: '',
    querySelector: (selector: unknown) => (selector === '#canvas' ? c : null),
    addEventListener() {},
    removeEventListener() {},
  };
}

export async function setupPyodide({
  packages = [],
  canvas = null,
  indexURL = cdnIndexURL,
  config,
}: SetupOptions = {}): Promise<PyodideInterface> {
  const pyodide = await loadPyodide({
    ...config,
    // The default matplotlib backend needs `document`; force Agg in a worker.
    env: { MPLBACKEND: 'AGG', ...config?.env },
    indexURL,
    packages,
  });
  if (canvas) {
    shimWorkerDom(canvas);
    // The typings only declare HTMLCanvasElement; OffscreenCanvas works at runtime.
    pyodide.canvas.setCanvas2D(canvas as unknown as HTMLCanvasElement);
  }
  return pyodide;
}

/** Write `files` (path -> text) below HOME, creating folders as needed. */
export function writeFiles(pyodide: PyodideInterface, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    const target = `${HOME}/${path.replace(/^\/+/, '')}`;
    const dir = target.slice(0, target.lastIndexOf('/'));
    pyodide.FS.mkdirTree(dir);
    pyodide.FS.writeFile(target, text);
  }
}
