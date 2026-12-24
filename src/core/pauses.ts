import type { PauseReason, TimingConfig } from './types';
import { createRng, seedFrom } from './prng';
import {
  findWordSpans,
  isUnicodeWordAtom,
  type GraphemeAtom,
} from './text';

export interface StructuralPauseSpec {
  /** Pause is emitted immediately before this target atom index is first typed. */
  atomIndex: number;
  id: string;
  reason: PauseReason;
}

const PAUSE_PRIORITY: Record<PauseReason, number> = {
  paragraph: 4,
  sentence: 3,
  comma: 2,
  distraction: 1,
  notice: 0,
};

const COMMA_LIKE = new Set([',', ';', ':']);
const SENTENCE_END = new Set(['.', '!', '?']);

function putPause(
  map: Map<number, StructuralPauseSpec>,
  spec: StructuralPauseSpec,
): void {
  const existing = map.get(spec.atomIndex);
  if (!existing || PAUSE_PRIORITY[spec.reason] > PAUSE_PRIORITY[existing.reason]) {
    map.set(spec.atomIndex, spec);
  }
}

/**
 * Structural pauses are anchored semantically to target atom indices (never
 * to event ids or op positions), so toggling an event never renames them.
 *
 * - sentence: after `.`, `!` or `?` when followed by a single space (anchored
 *   before the following space atom)
 * - comma: after `,`, `;` or `:` when followed by a space or word character
 *   (anchored before the following atom)
 * - paragraph: before the first newline of a newline run, except at the very
 *   start of the text
 * - distraction: occasionally before a word start (never the first word and
 *   never directly after a newline)
 */
export function collectStructuralPauses(
  atoms: readonly GraphemeAtom[],
  timing: TimingConfig,
  seed: number,
): Map<number, StructuralPauseSpec> {
  const pauses = new Map<number, StructuralPauseSpec>();
  const n = atoms.length;

  // Punctuation pauses.
  for (let i = 0; i + 1 < n; i++) {
    const c = atoms[i]!.text;
    const next = atoms[i + 1]!.text;
    if (c.length !== 1) continue;
    if (SENTENCE_END.has(c)) {
      if (next === ' ') {
        putPause(pauses, {
          atomIndex: i + 1,
          id: `p:sentence:${i}`,
          reason: 'sentence',
        });
      }
    } else if (COMMA_LIKE.has(c)) {
      const wordNext = isUnicodeWordAtom(next);
      if (wordNext || next === ' ') {
        putPause(pauses, {
          atomIndex: i + 1,
          id: `p:comma:${i}`,
          reason: 'comma',
        });
      }
    }
  }

  // Paragraph pauses: before the first newline of each newline run.
  for (let i = 1; i < n; i++) {
    if (atoms[i]!.text === '\n' && atoms[i - 1]!.text !== '\n') {
      putPause(pauses, {
        atomIndex: i,
        id: `p:paragraph:${i}`,
        reason: 'paragraph',
      });
    }
  }

  // Occasional distraction pauses before word starts.
  const distractionRate = timing.distractionRatePer100Words;
  const words = findWordSpans(atoms);
  if (distractionRate > 0 && words.length > 1) {
    const rng = createRng(seedFrom(seed, 'distraction-pauses'));
    const p = distractionRate / 100;
    for (let w = 0; w < words.length; w++) {
      const u = rng.next();
      if (w === 0) continue;
      if (u >= p) continue;
      const start = words[w]!.start;
      if (start <= 0) continue;
      if (atoms[start - 1]!.text === '\n') continue;
      putPause(pauses, {
        atomIndex: start,
        id: `p:distraction:${start}`,
        reason: 'distraction',
      });
    }
  }

  return pauses;
}
