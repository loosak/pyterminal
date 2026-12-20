import { highlight } from './highlight';

export interface EditorIO {
  /** Write raw bytes/escape codes to the terminal. */
  write(data: string): void;
  /** A full line was entered. The host must call `prompt()` when it has finished with it. */
  submit(line: string): void;
  /** Ctrl-C: drop any half-typed multi-line block. */
  interrupt(): void;
  /** Tab completion for the text before the cursor. `start` is a code-point index. */
  complete(source: string): Promise<{ items: string[]; start: number }>;
}

// One escape sequence, or one code point.
const KEYS = /\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|[\s\S]/gu;

const PS_SGR = '\x1b[32m';
const RESET = '\x1b[0m';

/**
 * Minimal readline for a terminal emulator that only gives us raw input:
 * editing, history, wrap-aware redraw, syntax highlighting and Tab completion.
 * While the host is busy (`prompt()` not yet called) keystrokes are queued and
 * replayed afterwards, like type-ahead in a real terminal.
 */
export class LineEditor {
  #io: EditorIO;
  #cols: () => number;
  #ps = '>>> ';
  #buf: string[] = [];
  #pos = 0;
  #row = 0; // terminal row (relative to the prompt's first row) the cursor sits on
  #history: string[] = [];
  #hist = -1; // index while browsing history, -1 = editing the draft
  #draft = '';
  #locked = true;
  #suspended = false;
  #epoch = 0; // bumped by lock(), so answers to requests made before it can be told apart
  #queue = '';

  constructor(io: EditorIO, cols: () => number) {
    this.#io = io;
    this.#cols = cols;
  }

  /** Stop accepting input (a new interpreter is starting). Drops the line and any queued type-ahead. */
  lock() {
    this.#epoch++;
    this.#locked = true;
    this.#suspended = false;
    this.#buf = [];
    this.#pos = 0;
    this.#row = 0;
    this.#hist = -1;
    this.#queue = '';
  }

  /**
   * Step aside while something else writes to the terminal (code run from an editor): erase the
   * prompt, keep the draft, queue keystrokes. Returns whether a prompt was erased (the cursor is then
   * at the start of a line). Does nothing while the editor is locked, i.e. when no prompt is showing.
   */
  suspend(): boolean {
    if (this.#locked) return false;
    this.#io.write((this.#row > 0 ? `\x1b[${this.#row}A` : '') + '\r\x1b[J');
    this.#row = 0;
    this.#locked = true;
    this.#suspended = true;
    return true;
  }

  /** Redraw the prompt and the draft after `suspend()`, and replay the keystrokes queued meanwhile. */
  resume() {
    if (!this.#suspended) return;
    this.#suspended = false;
    this.#locked = false;
    this.#row = 0;
    this.#paint();
    this.#drain();
  }

  /** Clear screen and scrollback, then redraw the prompt if one is active. */
  clear() {
    this.#io.write('\x1b[H\x1b[2J\x1b[3J');
    this.#row = 0;
    if (!this.#locked) this.#paint();
  }

  /** Show a fresh prompt and accept input again. */
  prompt(ps: string) {
    this.#ps = ps;
    this.#buf = [];
    this.#pos = 0;
    this.#row = 0;
    this.#hist = -1;
    this.#suspended = false;
    this.#locked = false;
    this.#paint();
    this.#drain();
  }

  feed(data: string) {
    if (this.#locked) {
      this.#queue += data;
      return;
    }
    const keys = data.match(KEYS) ?? [];
    let text = '';
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k >= ' ' && k !== '\x7f') {
        text += k; // printable (escape sequences start with \x1b, which is < ' ')
        continue;
      }
      if (text) {
        this.#insert(text);
        text = '';
      }
      this.#key(k);
      if (this.#locked) {
        this.#queue += keys.slice(i + 1).join('');
        return;
      }
    }
    if (text) this.#insert(text);
  }

  #drain() {
    const q = this.#queue;
    this.#queue = '';
    if (q) this.feed(q);
  }

  #key(k: string) {
    switch (k) {
      case '\r':
      case '\n':
        return this.#enter();
      case '\x7f':
      case '\b':
        if (this.#pos > 0) {
          this.#buf.splice(--this.#pos, 1);
          this.#paint();
        }
        return;
      case '\x1b[3~':
      case '\x04': // Ctrl-D
        if (this.#pos < this.#buf.length) {
          this.#buf.splice(this.#pos, 1);
          this.#paint();
        }
        return;
      case '\x1b[D':
      case '\x1bOD':
      case '\x02':
        return this.#move(this.#pos - 1);
      case '\x1b[C':
      case '\x1bOC':
      case '\x06':
        return this.#move(this.#pos + 1);
      case '\x1b[H':
      case '\x1bOH':
      case '\x01':
        return this.#move(0);
      case '\x1b[F':
      case '\x1bOF':
      case '\x05':
        return this.#move(this.#buf.length);
      case '\x1b[A':
      case '\x1bOA':
        return this.#older();
      case '\x1b[B':
      case '\x1bOB':
        return this.#newer();
      case '\x0b': // Ctrl-K
        this.#buf.length = this.#pos;
        return this.#paint();
      case '\x15': // Ctrl-U
        this.#buf.splice(0, this.#pos);
        this.#pos = 0;
        return this.#paint();
      case '\x17': // Ctrl-W
        return this.#killWord();
      case '\x0c': // Ctrl-L
        return this.clear();
      case '\x03': // Ctrl-C
        this.#move(this.#buf.length);
        this.#io.write('^C\r\n');
        this.#io.interrupt();
        return this.prompt('>>> ');
      case '\t':
        return this.#tab();
    }
    // anything else (unknown escape sequences, other control codes) is ignored
  }

  #insert(text: string) {
    const chars = Array.from(text);
    this.#buf.splice(this.#pos, 0, ...chars);
    this.#pos += chars.length;
    this.#paint();
  }

  #move(pos: number) {
    const next = Math.min(Math.max(pos, 0), this.#buf.length);
    if (next === this.#pos) return;
    this.#pos = next;
    this.#paint();
  }

  #killWord() {
    let i = this.#pos;
    while (i > 0 && /\s/.test(this.#buf[i - 1])) i--;
    while (i > 0 && !/\s/.test(this.#buf[i - 1])) i--;
    this.#buf.splice(i, this.#pos - i);
    this.#pos = i;
    this.#paint();
  }

  #set(text: string) {
    this.#buf = Array.from(text);
    this.#pos = this.#buf.length;
    this.#paint();
  }

  #older() {
    if (!this.#history.length) return;
    if (this.#hist === -1) {
      this.#draft = this.#buf.join('');
      this.#hist = this.#history.length;
    }
    if (this.#hist > 0) this.#set(this.#history[--this.#hist]);
  }

  #newer() {
    if (this.#hist === -1) return;
    if (++this.#hist >= this.#history.length) {
      this.#hist = -1;
      this.#set(this.#draft);
    } else {
      this.#set(this.#history[this.#hist]);
    }
  }

  #enter() {
    const line = this.#buf.join('');
    this.#pos = this.#buf.length;
    this.#paint();
    this.#io.write('\r\n');
    if (line.trim() && this.#history.at(-1) !== line) this.#history.push(line);
    this.#locked = true;
    this.#io.submit(line);
  }

  #tab() {
    const before = this.#buf.slice(0, this.#pos).join('');
    if (/(^|\s)$/.test(before)) return this.#insert('    ');

    this.#locked = true;
    // If lock() ran meanwhile (the interpreter was reset), the answer belongs to the old prompt: drop it.
    const epoch = this.#epoch;
    this.#io
      .complete(before)
      .then(({ items, start }) => {
        if (epoch !== this.#epoch) return;
        this.#locked = false;
        if (!items.length) return;
        const typed = Array.from(before).slice(start).join('');
        const prefix = commonPrefix(items);
        if (prefix.length > typed.length) {
          this.#insert(prefix.slice(typed.length));
        } else if (items.length > 1) {
          this.#showList(items);
        }
      })
      .catch(() => {
        if (epoch === this.#epoch) this.#locked = false;
      })
      .finally(() => {
        if (epoch === this.#epoch) this.#drain();
      });
  }

  #showList(items: string[]) {
    const keep = this.#pos;
    this.#move(this.#buf.length);
    const shown = items.slice(0, 60);
    const more = items.length > shown.length ? '  …' : '';
    this.#io.write('\r\n' + shown.join('  ') + more + '\r\n');
    this.#pos = keep;
    this.#row = 0;
    this.#paint();
  }

  /** Redraw prompt + input and put the cursor where `#pos` says. Handles wrapped lines. */
  #paint() {
    const cols = Math.max(1, this.#cols());
    const psLen = this.#ps.length;
    const total = psLen + this.#buf.length;

    let out = '';
    if (this.#row > 0) out += `\x1b[${this.#row}A`;
    out += '\r\x1b[J' + PS_SGR + this.#ps + RESET + highlight(this.#buf.join(''));

    // Writing exactly to the last column leaves the cursor in a deferred-wrap
    // state; force the wrap so row/column maths below holds.
    if (total > 0 && total % cols === 0) out += ' \r';
    const endRow = Math.floor(total / cols);

    const target = psLen + this.#pos;
    const row = Math.floor(target / cols);
    const col = target % cols;
    if (endRow > row) out += `\x1b[${endRow - row}A`;
    out += '\r';
    if (col) out += `\x1b[${col}C`;

    this.#row = row;
    this.#io.write(out);
  }
}

function commonPrefix(items: string[]): string {
  let prefix = items[0];
  for (const item of items) {
    let i = 0;
    while (i < prefix.length && i < item.length && prefix[i] === item[i]) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix;
}
