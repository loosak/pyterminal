import type { ITheme } from 'ghostty-web';

export type TerminalTheme = ITheme;

/** The look the terminal has unless a `theme` prop overrides some of it. */
export const defaultTheme: TerminalTheme = {
  background: '#0d1117',
  foreground: '#c9d1d9',
  cursor: '#58a6ff',
  selectionBackground: '#264f78',
  red: '#ff7b72',
  green: '#7ee787',
  yellow: '#e3b341',
  magenta: '#d2a8ff',
  cyan: '#79c0ff',
  brightBlack: '#6e7681',
};

export const defaultFontFamily = 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace';
