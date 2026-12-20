import { readFileSync } from 'node:fs'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

// The version shown in the page header comes from package.json: bump it there on every change.
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

const isolation = () => ({
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  // Pyodide locates its own runtime files at load time; don't pre-bundle it.
  optimizeDeps: { exclude: ['pyodide'] },
  // The REPL worker is a module worker (Pyodide falls back to import() there).
  worker: { format: 'es' },
  // Cross-origin isolation gives the page SharedArrayBuffer, which is what lets the stop button interrupt running
  // code without restarting the interpreter. Whatever serves the built app needs the same two headers.
  server: { headers: isolation() },
  preview: { headers: isolation() },
})
