/** Tiny regex-based Python highlighter that emits ANSI colours for the input line. */

const KEYWORDS = new Set(
  (
    'and as assert async await break class continue def del elif else except finally for from ' +
    'global if import in is lambda nonlocal not or pass raise return try while with yield'
  ).split(' '),
);
const CONSTANTS = new Set(['True', 'False', 'None']);

const SGR = {
  comment: '\x1b[90m',
  string: '\x1b[32m',
  number: '\x1b[33m',
  keyword: '\x1b[35m',
  constant: '\x1b[36m',
  reset: '\x1b[0m',
};

const TOKEN = new RegExp(
  [
    String.raw`(?<comment>#.*)`,
    // prefix + '''...''' | """...""" | '...' | "..." (an unterminated string still colours)
    String.raw`(?<string>[rRbBfFuU]{0,2}(?:'''[\s\S]*?(?:'''|$)|"""[\s\S]*?(?:"""|$)|'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?))`,
    String.raw`(?<number>\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?[jJ]?))`,
    String.raw`(?<word>[A-Za-z_]\w*)`,
  ].join('|'),
  'g',
);

export function highlight(source: string): string {
  let out = '';
  let last = 0;
  for (const m of source.matchAll(TOKEN)) {
    const { comment, string, number, word } = m.groups!;
    let sgr = '';
    if (comment !== undefined) sgr = SGR.comment;
    else if (string !== undefined) sgr = SGR.string;
    else if (number !== undefined) sgr = SGR.number;
    else if (word !== undefined) {
      if (CONSTANTS.has(word)) sgr = SGR.constant;
      else if (KEYWORDS.has(word)) sgr = SGR.keyword;
    }
    out += source.slice(last, m.index);
    out += sgr ? sgr + m[0] + SGR.reset : m[0];
    last = m.index + m[0].length;
  }
  return out + source.slice(last);
}
