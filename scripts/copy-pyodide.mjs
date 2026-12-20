// Copies the Pyodide runtime from node_modules into public/pyodide/ so the browser
// loads it from our own origin (no cross-origin import() of pyodide.asm.mjs).
// Packages (numpy, pygame-ce, ...) are not in the npm package; they still come from the CDN.
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const from = new URL('../node_modules/pyodide/', import.meta.url);
const to = new URL('../public/pyodide/', import.meta.url);
const files = ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];

await mkdir(to, { recursive: true });
for (const f of files) await copyFile(new URL(f, from), new URL(f, to));
console.log(`pyodide runtime -> ${fileURLToPath(to)}`);
