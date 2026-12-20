/**
 * What Python code (which runs in a Web Worker, without `window` or `document`) can ask the page to do.
 *
 * In Python:   from host import clipboard, storage, alert, download
 *              text = await clipboard.read()
 *              await storage.set('score', '42')
 *              download('hello.txt', 'hi there')
 *
 * Every call crosses to the main thread and answers with a Promise, so use `await` where you need the result
 * (top-level `await` works at the prompt and in `exec`). Without `await`, the call still happens.
 * Arguments are plain data: str, int, float, bool, None, list, dict, bytes. Errors the browser throws
 * (a clipboard that is not allowed, say) arrive as exceptions at the `await`.
 *
 * `createPython({ host })` replaces this set (`{ ...browserHost, mine: { ... } }` adds to it, `false` turns the
 * bridge off). The functions run on the main thread: they can touch the DOM, the store of your app, anything.
 */

/** A host function: plain data in, plain data (or a Promise of it) out. */
export type HostFn = (...args: any[]) => unknown;
/** Functions, grouped any way you like: `{ clipboard: { read, write }, alert }`. */
export interface HostApi {
  [name: string]: HostFn | HostApi;
}
/** `HostApi` with the functions replaced by `null`: the part that can be sent to the worker as data. */
export interface HostShape {
  [name: string]: HostShape | null;
}

export const hostShape = (api: HostApi): HostShape =>
  Object.fromEntries(
    Object.entries(api).map(([name, value]) => [name, typeof value === 'function' ? null : hostShape(value)]),
  );

/** Keys written by Python live under this prefix, so they cannot clobber the page's own localStorage entries. */
export const STORAGE_PREFIX = 'py.';

export const browserHost = {
  /** The system clipboard. Browsers only allow it while the page is focused, and may ask for permission. */
  clipboard: {
    read: (): Promise<string> => navigator.clipboard.readText(),
    write: (text: string): Promise<void> => navigator.clipboard.writeText(String(text)),
  },
  /** localStorage, for values that should survive a reload (and a reset). Strings only. */
  storage: {
    get: (key: string): string | null => localStorage.getItem(STORAGE_PREFIX + key),
    set: (key: string, value: string): void => localStorage.setItem(STORAGE_PREFIX + key, String(value)),
    remove: (key: string): void => localStorage.removeItem(STORAGE_PREFIX + key),
    keys: (): string[] =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith(STORAGE_PREFIX))
        .map((k) => k.slice(STORAGE_PREFIX.length)),
    clear: (): void => {
      for (const k of Object.keys(localStorage)) if (k.startsWith(STORAGE_PREFIX)) localStorage.removeItem(k);
    },
  },
  /** Browser dialogs. They block the page until answered, which is what you want from `confirm`. */
  alert: (message: string): void => window.alert(String(message)),
  confirm: (message: string): boolean => window.confirm(String(message)),
  prompt: (message: string, initial = ''): string | null => window.prompt(String(message), initial),
  /** Save a file: text or bytes. */
  download: (filename: string, data: string | Uint8Array, mime = 'application/octet-stream'): void => {
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  /** Open a URL in a new tab. */
  open: (url: string): void => void window.open(String(url), '_blank', 'noopener'),
  /** What the page is, for scripts that adapt: address, title, language, whether the screen is a touch one. */
  page: (): { url: string; title: string; language: string; languages: string[]; touch: boolean } => ({
    url: location.href,
    title: document.title,
    language: navigator.language,
    languages: [...navigator.languages],
    touch: navigator.maxTouchPoints > 0,
  }),
} satisfies HostApi;
