import type { NormalizedInput, TextStats } from './types';

export const MAX_INPUT_CHARS = 50_000;

export interface GraphemeAtom {
  /** Grapheme text. */
  text: string;
  /** UTF-16 offset of this grapheme in the normalized text. */
  offset: number;
}

let cachedSegmenter: Intl.Segmenter | null | undefined;

function getSegmenter(): Intl.Segmenter | null {
  if (cachedSegmenter !== undefined) return cachedSegmenter;
  if (typeof Intl !== 'undefined' && typeof (Intl as { Segmenter?: unknown }).Segmenter === 'function') {
    cachedSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  } else {
    cachedSegmenter = null;
  }
  return cachedSegmenter;
}

/**
 * Split text into grapheme clusters. Uses Intl.Segmenter when available and
 * falls back to code-point iteration (Array.from) otherwise.
 */
export function segmentGraphemes(text: string): string[] {
  if (text.length === 0) return [];
  const segmenter = getSegmenter();
  if (segmenter) {
    const out: string[] = [];
    for (const seg of segmenter.segment(text)) out.push(seg.segment);
    return out;
  }
  return Array.from(text);
}

/** Grapheme atoms with their UTF-16 offsets. */
export function segmentAtoms(text: string): GraphemeAtom[] {
  if (text.length === 0) return [];
  const segmenter = getSegmenter();
  if (segmenter) {
    const out: GraphemeAtom[] = [];
    for (const seg of segmenter.segment(text)) out.push({ text: seg.segment, offset: seg.index });
    return out;
  }
  const out: GraphemeAtom[] = [];
  let offset = 0;
  for (const ch of text) {
    out.push({ text: ch, offset });
    offset += ch.length;
  }
  return out;
}

/**
 * A safe atom is exactly one UTF-16 code unit in the printable ASCII range
 * 0x20..0x7E. Everything else (newline, tab, non-ASCII, emoji, combining
 * sequences, CR) is protected and is never deleted or rewritten.
 */
export function isSafeAtom(atom: string): boolean {
  if (atom.length !== 1) return false;
  const code = atom.charCodeAt(0);
  return code >= 0x20 && code <= 0x7e;
}

export function isNewlineAtom(atom: string): boolean {
  return atom === '\n';
}

/** ASCII word character for typo targeting: letters, digits, apostrophe. */
export function isAsciiWordAtom(atom: string): boolean {
  if (atom.length !== 1) return false;
  const code = atom.charCodeAt(0);
  return (
    (code >= 0x30 && code <= 0x39) || // 0-9
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    code === 0x27 // '
  );
}

export function isAsciiAlnum(atom: string): boolean {
  if (atom.length !== 1) return false;
  const code = atom.charCodeAt(0);
  return (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

const UNICODE_WORD_RE = /[\p{L}\p{N}]/u;
const APOSTROPHES = new Set(["'", '\u2019']);

/** True when the atom is a Unicode letter or number (one grapheme). */
export function isUnicodeWordAtom(atom: string): boolean {
  // Combining-only graphemes (e.g. a lone accent) are not word atoms.
  if (atom.length === 1) {
    const code = atom.charCodeAt(0);
    if (code < 0x80) return isAsciiAlnum(atom);
  }
  return UNICODE_WORD_RE.test(atom);
}

export interface WordSpan {
  /** Atom index of the first atom. */
  start: number;
  /** Atom index one past the last atom. */
  end: number;
}

/**
 * Word spans over grapheme atoms. Word-internal apostrophes join letters
 * (e.g. "don't" is one word). CJK runs without spaces count as one word.
 */
export function findWordSpans(atoms: readonly GraphemeAtom[]): WordSpan[] {
  const spans: WordSpan[] = [];
  let start = -1;
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i]!.text;
    const word = isUnicodeWordAtom(a);
    if (word) {
      if (start < 0) start = i;
      continue;
    }
    if (start >= 0) {
      // Allow an apostrophe surrounded by word atoms to stay inside the word.
      if (APOSTROPHES.has(a) && i + 1 < atoms.length && isUnicodeWordAtom(atoms[i + 1]!.text)) {
        continue;
      }
      spans.push({ start, end: i });
      start = -1;
    }
  }
  if (start >= 0) spans.push({ start, end: atoms.length });
  return spans;
}

/** ASCII word runs inside the text: maximal runs of [A-Za-z0-9']. */
export function findAsciiWordSpans(atoms: readonly GraphemeAtom[]): WordSpan[] {
  const spans: WordSpan[] = [];
  let start = -1;
  for (let i = 0; i < atoms.length; i++) {
    if (isAsciiWordAtom(atoms[i]!.text)) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      spans.push({ start, end: i });
      start = -1;
    }
  }
  if (start >= 0) spans.push({ start, end: atoms.length });
  return spans;
}

/**
 * Normalize and validate raw input:
 * - CRLF and lone CR become LF.
 * - NUL is rejected.
 * - Empty input throws; all-whitespace input is allowed with a warning.
 * - Length is limited to MAX_INPUT_CHARS after normalization.
 * - Every other character is preserved exactly.
 */
export function normalizeInput(input: string): NormalizedInput {
  if (typeof input !== 'string') {
    throw new Error('Input text must be a string.');
  }
  if (input.length === 0) {
    throw new Error('Input text is empty. Enter some text to type.');
  }
  const text = input.replace(/\r\n?/g, '\n');
  if (text.includes('\u0000')) {
    throw new Error('Input text contains a NUL character (U+0000), which is not supported.');
  }
  if (text.length > MAX_INPUT_CHARS) {
    throw new Error(
      `Input text is too long (${text.length} characters after normalization). The maximum is ${MAX_INPUT_CHARS} characters.`,
    );
  }

  const warnings: string[] = [];
  let hasTabs = false;
  let hasNewlines = false;
  let hasNonWhitespace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\t') hasTabs = true;
    else if (ch === '\n') hasNewlines = true;
    else if (ch !== ' ' && ch !== '\f' && ch !== '\v' && ch !== '\u00a0' && ch !== '\u2028' && ch !== '\u2029' && ch !== '\ufeff') {
      hasNonWhitespace = true;
    }
  }
  const trailingNewline = text.endsWith('\n');

  if (hasTabs) {
    warnings.push('Input contains tab characters; tabs are typed as protected literal characters.');
  }
  if (hasNewlines) {
    const count = text.split('\n').length - 1;
    warnings.push(
      `Input contains ${count} line break${count === 1 ? '' : 's'}; newlines are typed as protected line breaks with paragraph pauses.`,
    );
  }
  if (trailingNewline) {
    warnings.push('Input ends with a trailing newline; some targets (such as forms) may submit early.');
  }
  if (!hasNonWhitespace) {
    warnings.push('Input contains only whitespace.');
  }

  return { text, warnings };
}

/** Statistics over raw text (line endings normalized for counting only). */
export function countTextStats(text: string): TextStats {
  const safe = typeof text === 'string' ? text : '';
  const normalized = safe.replace(/\r\n?/g, '\n');
  const atoms = segmentAtoms(normalized);
  const graphemes = atoms.length;
  const words = findWordSpans(atoms).length;
  let newlineCount = 0;
  let hasTabs = false;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '\n') newlineCount++;
    else if (ch === '\t') hasTabs = true;
  }
  const hasNewlines = newlineCount > 0;
  const lines = safe.length === 0 ? 0 : newlineCount + 1;
  return {
    chars: safe.length,
    graphemes,
    words,
    lines,
    hasTabs,
    hasNewlines,
    trailingNewline: /(?:\r\n|\r|\n)$/.test(safe),
  };
}
