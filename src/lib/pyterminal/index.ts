/**
 * pyterminal: a ghostty-web terminal for a python-runtime interpreter, as a Svelte 5 component.
 *
 *   <PyTerminal runtime={python} />
 *
 * `attach` is the same thing without Svelte or the DOM, for any `{ write, cols }` sink.
 */
export { default as PyTerminal } from './PyTerminal.svelte';
export { attach } from './session';
export type { Session, SessionOptions, TerminalRuntime, TerminalSink } from './session';
export { defaultFontFamily, defaultTheme } from './theme';
export type { TerminalTheme } from './theme';
export { LineEditor } from './lineEditor';
export type { EditorIO } from './lineEditor';
