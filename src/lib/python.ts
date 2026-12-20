/**
 * The page's interpreter: one shared instance, configured for this app.
 * Components import `python` from here; the runtime itself lives in ./python-runtime.
 */
import { createPython } from './python-runtime';

// src/demos/*.py are importable from the REPL: `import starfield`.
const demos = import.meta.glob<string>('../demos/*.py', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const python = createPython({
  // The Pyodide runtime is served from our own origin (public/pyodide/, see scripts/copy-pyodide.mjs),
  // which avoids a cross-origin import() of the CDN. Wheels (numpy, pygame-ce, ...) still come from jsDelivr.
  indexURL: `${import.meta.env.BASE_URL}pyodide/`,
  files: Object.fromEntries(Object.entries(demos).map(([path, source]) => [path.split('/').pop()!, source])),
});

// Hot reload replaces this module; do not leave the old worker running.
if (import.meta.hot) import.meta.hot.dispose(() => python.dispose());
