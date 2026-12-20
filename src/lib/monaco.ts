/**
 * Monaco for a Python snippet editor: the core editor plus the everyday features, the Python
 * grammar and no other language. It is loaded with `import('./monaco')` (see CodeEditor.svelte),
 * so none of it is in the page's first bundle.
 *
 * `monaco-editor/editor/editor.main.js` is the all-in-one entry and also works; this list is its
 * feature imports minus the diff editor, the other languages and their language services.
 * The specifiers are the 0.58 ones (`monaco-editor/editor/...` maps to esm/vs/editor/... through the
 * package's `exports`); older versions use `monaco-editor/esm/vs/...`.
 */
import * as monaco from 'monaco-editor/editor/editor.api.js';

import 'monaco-editor/features/codicon/register.js'; // the icon font (suggest widget, find widget, ...)
import 'monaco-editor/editor/browser/coreCommands.js';
import 'monaco-editor/editor/browser/widget/codeEditor/codeEditorWidget.js';
import 'monaco-editor/editor/common/standaloneStrings.js';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js';
import 'monaco-editor/editor/contrib/caretOperations/browser/caretOperations.js';
import 'monaco-editor/editor/contrib/caretOperations/browser/transpose.js';
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js';
import 'monaco-editor/editor/contrib/comment/browser/comment.js';
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js';
import 'monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo.js';
import 'monaco-editor/editor/contrib/find/browser/findController.js';
import 'monaco-editor/editor/contrib/folding/browser/folding.js';
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/editor/contrib/indentation/browser/indentation.js';
import 'monaco-editor/editor/contrib/lineSelection/browser/lineSelection.js';
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js';
import 'monaco-editor/editor/contrib/multicursor/browser/multicursor.js';
import 'monaco-editor/editor/contrib/parameterHints/browser/parameterHints.js';
import 'monaco-editor/editor/contrib/smartSelect/browser/smartSelect.js';
import 'monaco-editor/editor/contrib/snippet/browser/snippetController2.js';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/editor/contrib/tokenization/browser/tokenization.js';
import 'monaco-editor/editor/contrib/unicodeHighlighter/browser/unicodeHighlighter.js';
import 'monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter.js';
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js';
import 'monaco-editor/editor/standalone/browser/quickAccess/standaloneCommandsQuickAccess.js'; // F1
import 'monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess.js'; // ctrl+G
import 'monaco-editor/languages/definitions/python/register.js';

import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

// The editor worker does the diff and word-based work; Python needs no language-service worker.
self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// The page's palette (see App.svelte), on top of the stock dark theme.
monaco.editor.defineTheme('pyterminal', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#0d1117',
    'editor.foreground': '#e6edf3',
    'editorLineNumber.foreground': '#6e7681',
    'editorLineNumber.activeForeground': '#c9d1d9',
    'editor.lineHighlightBackground': '#161b2280',
    'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': '#264f78aa',
    'editorCursor.foreground': '#58a6ff',
    'editorIndentGuide.background1': '#21262d',
    'editorIndentGuide.activeBackground1': '#30363d',
    'editorWidget.background': '#161b22',
    'editorWidget.border': '#30363d',
    'editorSuggestWidget.background': '#161b22',
    'editorSuggestWidget.border': '#30363d',
    'editorSuggestWidget.selectedBackground': '#21262d',
    'scrollbarSlider.background': '#8b949e33',
    'scrollbarSlider.hoverBackground': '#8b949e55',
  },
});

/** The subset of the python runtime that completion needs (the shared `python` object fits). */
export interface Completer {
  status: { state: string };
  complete(source: string): Promise<{ items: string[]; start: number }>;
}

/**
 * Complete names from the live interpreter, so the editor knows what the terminal defined
 * (`x = 5` there, `x` here). Same engine as Tab at the prompt, fed the text before the cursor.
 */
export function registerPythonCompletion(runtime: Completer): monaco.IDisposable {
  return monaco.languages.registerCompletionItemProvider('python', {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position) {
      // A running program holds the interpreter; do not queue behind it, the list would arrive too late.
      if (runtime.status.state !== 'ready') return { suggestions: [] };

      const line = model.getValueInRange(new monaco.Range(position.lineNumber, 1, position.lineNumber, position.column));
      const indent = line.length - line.trimStart().length;
      const { items, start } = await runtime.complete(line.slice(indent));
      const range = new monaco.Range(position.lineNumber, indent + start + 1, position.lineNumber, position.column);
      return {
        suggestions: items.map((text) => ({
          label: text,
          kind: text.endsWith('(') ? monaco.languages.CompletionItemKind.Function : monaco.languages.CompletionItemKind.Variable,
          insertText: text,
          range,
        })),
      };
    },
  });
}

export { monaco };
