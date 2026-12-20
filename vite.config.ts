import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

const isolation = () => ({
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte()],
  // Pyodide locates its own runtime files at load time; don't pre-bundle it.
  optimizeDeps: { exclude: ['pyodide'] },
  // The REPL worker is a module worker (Pyodide falls back to import() there).
  worker: { format: 'es' },
  // Cross-origin isolation gives the page SharedArrayBuffer, which is what lets the stop button interrupt running
  // code without restarting the interpreter. Whatever serves the built app needs the same two headers.
  server: { headers: isolation() },
  preview: { headers: isolation() },
})
