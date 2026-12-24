import type { TimingConfig } from './types';
import { createRng, seedFrom, type Rng } from './prng';
import {
  findAsciiWordSpans,
  type GraphemeAtom,
  type WordSpan,
} from './text';

export type MistakeKind = 'substitution' | 'transposition' | 'duplication';

export interface MistakePlan {
  kind: 'mistake';
  id: string;
  /** First target atom index replaced/mistyped. */
  p: number;
  /** One past the last target atom covered by the mistake (p + d). */
  q: number;
  wordStart: number;
  wordEnd: number;
  targetAtoms: string[];
  wrongAtoms: string[];
  mistakeKind: MistakeKind;
  immediate: boolean;
  label: string;
}

export interface RewindPlan {
  kind: 'rewind';
  id: string;
  start: number;
  end: number;
  phraseAtoms: string[];
  label: string;
}

export interface EventPlanResult {
  /** All planned events (sorted by start atom), including disabled ones. */
  all: Array<MistakePlan | RewindPlan>;
  mistakes: MistakePlan[];
  rewinds: RewindPlan[];
  /** Atoms covered by rewind phrases; mistakes never touch these. */
  rewindCovered: Uint8Array;
}

const MIN_REWIND_ATOMS = 4;
const MAX_REWIND_ATOMS = 24;
const MAX_REWIND_WORDS = 3;

const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const KEY_ROW_OFFSETS = [0, 0.5, 1.0];

function buildLetterNeighbors(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (let r = 0; r < KEY_ROWS.length; r++) {
    const row = KEY_ROWS[r]!;
    for (let i = 0; i < row.length; i++) {
      const key = row[i]!;
      const x = i + KEY_ROW_OFFSETS[r]!;
      const neighbors: string[] = [];
      for (let r2 = 0; r2 < KEY_ROWS.length; r2++) {
        const row2 = KEY_ROWS[r2]!;
        for (let i2 = 0; i2 < row2.length; i2++) {
          if (r2 === r && Math.abs(i2 - i) !== 1) continue;
          if (r2 !== r) {
            const x2 = i2 + KEY_ROW_OFFSETS[r2]!;
            if (Math.abs(x2 - x) > 0.8) continue;
          }
          neighbors.push(row2[i2]!);
        }
      }
      map.set(key, neighbors);
    }
  }
  return map;
}

const LETTER_NEIGHBORS = buildLetterNeighbors();
const DIGIT_ROW = '1234567890';
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

/** Pick a plausible wrong key for the target atom (neighbor key or random letter). */
function pickWrongChar(target: string, rng: Rng): string {
  const isUpper = target.length === 1 && target >= 'A' && target <= 'Z';
  const lower = target.toLowerCase();
  let wrong: string;
  if (/^[a-z]$/.test(lower)) {
    const neighbors = LETTER_NEIGHBORS.get(lower) ?? [];
    if (neighbors.length > 0 && rng.next() < 0.7) {
      wrong = rng.pick(neighbors);
    } else {
      do {
        wrong = rng.pick(ALPHABET.split(''));
      } while (wrong === lower);
    }
  } else if (/^[0-9]$/.test(lower)) {
    const idx = DIGIT_ROW.indexOf(lower);
    const neighbors: string[] = [];
    if (idx > 0) neighbors.push(DIGIT_ROW[idx - 1]!);
    if (idx >= 0 && idx < DIGIT_ROW.length - 1) neighbors.push(DIGIT_ROW[idx + 1]!);
    if (neighbors.length > 0 && rng.next() < 0.7) {
      wrong = rng.pick(neighbors);
    } else {
      do {
        wrong = String(rng.int(10));
      } while (wrong === lower);
    }
  } else {
    // Apostrophe target.
    const neighbors = [';', 'l', 'k'];
    wrong = rng.next() < 0.7 ? rng.pick(neighbors) : rng.pick(ALPHABET.split(''));
  }
  if (isUpper) wrong = wrong.toUpperCase();
  if (wrong === target) wrong = target === 'x' ? 'z' : 'x';
  return wrong;
}

function formatWrongText(wrongAtoms: readonly string[]): string {
  return JSON.stringify(wrongAtoms.join(''));
}

function formatRewindLabel(phraseAtoms: readonly string[]): string {
  const full = phraseAtoms.join('');
  const display = full.length > 26 ? `${full.slice(0, 23)}...` : full;
  return `rewind ${JSON.stringify(display)} (${full.length} chars backspaced, retyped)`;
}

interface PendingMistake {
  pRel: number;
  d: number;
  kind: MistakeKind;
  wrongAtoms: string[];
  immediate: boolean;
}

function planRewinds(
  atoms: readonly GraphemeAtom[],
  asciiWords: readonly WordSpan[],
  timing: TimingConfig,
  seed: number,
  text: string,
): { rewinds: Array<{ start: number; end: number; phraseAtoms: string[] }>; covered: Uint8Array } {
  const covered = new Uint8Array(atoms.length);
  const rewinds: Array<{ start: number; end: number; phraseAtoms: string[] }> = [];
  const rate = timing.rewriteRatePer100Words;
  if (rate <= 0 || asciiWords.length === 0) return { rewinds, covered };

  const rng = createRng(seedFrom(seed, 'rewind-plan', text));
  const p = rate / 100;

  // Group ASCII words joined by exactly one space atom into phrase groups.
  const groups: WordSpan[][] = [];
  let current: WordSpan[] = [];
  for (const word of asciiWords) {
    if (current.length === 0) {
      current.push(word);
      continue;
    }
    const prev = current[current.length - 1]!;
    const gapStart = prev.end;
    const gapLen = word.start - gapStart;
    const singleSpace = gapLen === 1 && atoms[gapStart]?.text === ' ';
    if (singleSpace) {
      current.push(word);
    } else {
      groups.push(current);
      current = [word];
    }
  }
  if (current.length > 0) groups.push(current);

  for (const group of groups) {
    for (let j = 0; j < group.length; j++) {
      const startWord = group[j]!;
      if (covered[startWord.start]) continue;
      const candidates: Array<{ end: number; endWord: number }> = [];
      for (let k = j; k < group.length && k < j + MAX_REWIND_WORDS; k++) {
        const endWord = group[k]!;
        const len = endWord.end - startWord.start;
        if (len > MAX_REWIND_ATOMS) break;
        if (len >= MIN_REWIND_ATOMS) candidates.push({ end: endWord.end, endWord: k });
      }
      if (candidates.length === 0) continue;
      if (rng.next() >= p) continue;
      const chosen = rng.pick(candidates);
      for (let a = startWord.start; a < chosen.end; a++) covered[a] = 1;
      rewinds.push({
        start: startWord.start,
        end: chosen.end,
        phraseAtoms: atoms.slice(startWord.start, chosen.end).map((a) => a.text),
      });
      j = chosen.endWord; // loop increment moves past the phrase
    }
  }
  return { rewinds, covered };
}

function validStartsForKind(
  kind: MistakeKind,
  wordAtoms: readonly string[],
  occupied: readonly boolean[],
  delayedPos: number | null,
): number[] {
  const out: number[] = [];
  const len = wordAtoms.length;
  for (let p = 0; p < len; p++) {
    const d = kind === 'transposition' ? 2 : 1;
    if (p + d > len) break;
    // Any new mistake must finish before an already-placed delayed mistake so
    // the delayed word-end correction only ever unwinds clean forward text.
    if (delayedPos !== null && p + d > delayedPos) continue;
    let ok = true;
    for (let k = 0; k < d; k++) {
      if (occupied[p + k]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (kind === 'transposition' && wordAtoms[p] === wordAtoms[p + 1]) continue;
    out.push(p);
  }
  return out;
}

/**
 * Plan all human events deterministically from text, rates, correction mix and
 * seed. Selection never depends on timing delays, pins or disabled events.
 */
export function planEvents(atoms: readonly GraphemeAtom[], text: string, timing: TimingConfig, seed: number): EventPlanResult {
  const asciiWords = findAsciiWordSpans(atoms);
  const { rewinds, covered } = planRewinds(atoms, asciiWords, timing, seed, text);

  const mistakes: Array<{
    p: number;
    q: number;
    wordStart: number;
    wordEnd: number;
    targetAtoms: string[];
    wrongAtoms: string[];
    mistakeKind: MistakeKind;
    immediate: boolean;
  }> = [];

  const mistakeRate = timing.mistakeRatePer100Chars;
  let totalWordAtoms = 0;
  for (const w of asciiWords) totalWordAtoms += w.end - w.start;
  const scaleFactor = totalWordAtoms > 0 ? text.length / totalWordAtoms : 0;

  if (mistakeRate > 0 && totalWordAtoms > 0) {
    const rng = createRng(seedFrom(seed, 'mistake-plan', text));
    for (const word of asciiWords) {
      if (covered[word.start]) continue; // words inside rewind phrases stay clean
      const wordAtoms = atoms.slice(word.start, word.end).map((a) => a.text);
      const wordLen = wordAtoms.length;
      const expected = wordLen * (mistakeRate / 100) * scaleFactor;
      const base = Math.floor(expected);
      const count = Math.min(wordLen, base + (rng.next() < expected - base ? 1 : 0));
      if (count <= 0) continue;

      const occupied = new Array<boolean>(wordLen).fill(false);
      const placed: PendingMistake[] = [];
      let delayedPos: number | null = null;

      for (let m = 0; m < count; m++) {
        const roll = rng.next();
        let kind: MistakeKind = roll < 0.45 ? 'substitution' : roll < 0.8 ? 'transposition' : 'duplication';
        let positions = validStartsForKind(kind, wordAtoms, occupied, delayedPos);
        if (positions.length === 0) {
          for (const fallback of ['substitution', 'transposition', 'duplication'] as const) {
            const alt = validStartsForKind(fallback, wordAtoms, occupied, delayedPos);
            if (alt.length > 0) {
              kind = fallback;
              positions = alt;
              break;
            }
          }
        }
        if (positions.length === 0) break;
        const pRel = rng.pick(positions);
        const d = kind === 'transposition' ? 2 : 1;
        const immediateRoll = rng.next();
        let immediate = immediateRoll < timing.immediateCorrectionRatio;
        if (!immediate) {
          // Only one delayed mistake per word, and it must be the last one so
          // its word-end correction never has to unwind another event.
          const canDelay = delayedPos === null && placed.every((other) => other.pRel < pRel);
          if (!canDelay) immediate = true;
        }
        let wrongAtoms: string[];
        if (kind === 'substitution') {
          wrongAtoms = [pickWrongChar(wordAtoms[pRel]!, rng)];
        } else if (kind === 'transposition') {
          wrongAtoms = [wordAtoms[pRel + 1]!, wordAtoms[pRel]!];
        } else {
          wrongAtoms = [wordAtoms[pRel]!, wordAtoms[pRel]!];
        }
        for (let k = 0; k < d; k++) occupied[pRel + k] = true;
        if (!immediate) delayedPos = pRel;
        placed.push({ pRel, d, kind, wrongAtoms, immediate });
      }

      placed.sort((a, b) => a.pRel - b.pRel);
      for (const item of placed) {
        const p = word.start + item.pRel;
        mistakes.push({
          p,
          q: p + item.d,
          wordStart: word.start,
          wordEnd: word.end,
          targetAtoms: wordAtoms.slice(item.pRel, item.pRel + item.d),
          wrongAtoms: item.wrongAtoms,
          mistakeKind: item.kind,
          immediate: item.immediate,
        });
      }
    }
  }

  // Merge, sort by position, then assign stable ids in text order.
  type RawEvent =
    | { kind: 'rewind'; start: number; data: { start: number; end: number; phraseAtoms: string[] } }
    | {
        kind: 'mistake';
        start: number;
        data: {
          p: number;
          q: number;
          wordStart: number;
          wordEnd: number;
          targetAtoms: string[];
          wrongAtoms: string[];
          mistakeKind: MistakeKind;
          immediate: boolean;
        };
      };
  const raw: RawEvent[] = [
    ...rewinds.map((r): RawEvent => ({ kind: 'rewind', start: r.start, data: r })),
    ...mistakes.map((m): RawEvent => ({ kind: 'mistake', start: m.p, data: m })),
  ];
  raw.sort((a, b) => a.start - b.start || (a.kind === b.kind ? 0 : a.kind === 'rewind' ? -1 : 1));

  const all: Array<MistakePlan | RewindPlan> = [];
  const mistakePlans: MistakePlan[] = [];
  const rewindPlans: RewindPlan[] = [];
  let mistakeCounter = 0;
  let rewindCounter = 0;

  for (const item of raw) {
    if (item.kind === 'rewind') {
      const data = item.data;
      const plan: RewindPlan = {
        kind: 'rewind',
        id: `rewind-${++rewindCounter}`,
        start: data.start,
        end: data.end,
        phraseAtoms: data.phraseAtoms,
        label: formatRewindLabel(data.phraseAtoms),
      };
      rewindPlans.push(plan);
      all.push(plan);
    } else {
      const data = item.data;
      const clean = data.targetAtoms.join('');
      const wrong = data.wrongAtoms.join('');
      const fix = data.immediate ? 'immediate fix' : 'word-end fix';
      const plan: MistakePlan = {
        kind: 'mistake',
        id: `mistake-${++mistakeCounter}`,
        p: data.p,
        q: data.q,
        wordStart: data.wordStart,
        wordEnd: data.wordEnd,
        targetAtoms: data.targetAtoms,
        wrongAtoms: data.wrongAtoms,
        mistakeKind: data.mistakeKind,
        immediate: data.immediate,
        label: `typo ${formatWrongText(data.wrongAtoms)} -> ${JSON.stringify(clean)} (${fix})`,
      };
      mistakePlans.push(plan);
      all.push(plan);
    }
  }

  return { all, mistakes: mistakePlans, rewinds: rewindPlans, rewindCovered: covered };
}
