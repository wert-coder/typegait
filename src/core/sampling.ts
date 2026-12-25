import type { OpRole, PauseReason, RangeMs, TimingConfig } from './types';
import { clamp, rngFor } from './prng';

/** Theoretical mean delay for a lowercase letter before slowdown/jitter. */
export const BASE_TYPE_DELAY_MS = 105;

interface CharClass {
  weight: number;
  slowed: boolean;
}

/**
 * Typing difficulty for one grapheme. Lowercase letters are the baseline (1.0),
 * spaces are slightly slower, digits slower still, punctuation and uppercase
 * letters get punctuationSlowdown, and protected atoms (newlines, tabs,
 * non-ASCII) use neutral weights without slowdown.
 */
export function classifyAtom(atom: string): CharClass {
  if (atom.length === 1) {
    const c = atom.charCodeAt(0);
    if (c >= 0x61 && c <= 0x7a) return { weight: 1.0, slowed: false }; // a-z
    if (c >= 0x41 && c <= 0x5a) return { weight: 1.0, slowed: true }; // A-Z
    if (c >= 0x30 && c <= 0x39) return { weight: 1.1, slowed: false }; // 0-9
    if (c === 0x20) return { weight: 1.15, slowed: false }; // space
    if (c === 0x0a) return { weight: 1.5, slowed: false }; // newline (Enter)
    if (c === 0x09) return { weight: 1.25, slowed: false }; // tab
    if (c >= 0x21 && c <= 0x7e) return { weight: 1.35, slowed: true }; // ASCII punctuation/symbols
  }
  if (atom.length > 2) return { weight: 1.45, slowed: false }; // emoji sequences etc.
  return { weight: 1.3, slowed: false }; // non-ASCII graphemes
}

function rangeForPause(reason: PauseReason, timing: TimingConfig): RangeMs {
  switch (reason) {
    case 'comma':
      return timing.commaPauseMs;
    case 'sentence':
      return timing.sentencePauseMs;
    case 'paragraph':
      return timing.paragraphPauseMs;
    case 'distraction':
      return timing.distractionPauseMs;
    case 'notice':
      return timing.detectionDelayMs;
  }
}

/**
 * Raw type delay for a type op. Deterministic in (seed, opId, atom, role,
 * timing). Human keystrokes are log-normally skewed and bursty: the spread
 * grows with rhythmVariation, a baseline of randomness remains even at 0, and
 * occasional micro-hesitations make consecutive keystrokes visibly uneven.
 * The solver keeps this relative shape at every speed.
 */
export function sampleTypeDelayMs(
  seed: number,
  opId: string,
  atom: string,
  role: OpRole,
  timing: TimingConfig,
): number {
  const rng = rngFor(seed, 'type-op', opId);
  const cls = classifyAtom(atom);
  const slowdown = cls.slowed ? timing.punctuationSlowdown : 1;
  const roleFactor = role === 'retype' ? 1.04 : 1;
  const sigma = 0.14 + 0.46 * timing.rhythmVariation;
  const z = rng.normal();
  let jitter = clamp(Math.exp(sigma * z), 0.25, 4);
  // Occasional longer hesitation between keys (more likely with high variation).
  const hesitationChance = 0.06 + 0.16 * timing.rhythmVariation;
  if (rng.next() < hesitationChance) {
    jitter *= 1.25 + 0.7 * rng.next();
  }
  return BASE_TYPE_DELAY_MS * cls.weight * slowdown * roleFactor * jitter;
}

/** Raw backspace key interval sampled from backspaceIntervalMs. */
export function sampleBackspaceDelayMs(seed: number, opId: string, timing: TimingConfig): number {
  const rng = rngFor(seed, 'backspace-op', opId);
  return rng.range(timing.backspaceIntervalMs.minMs, timing.backspaceIntervalMs.maxMs);
}

/**
 * Raw pause duration: uniform sample from the reason's range multiplied by
 * pauseScale. Notice pauses sample detectionDelayMs. Pins are applied later by
 * the solver and never reach this function.
 */
export function samplePauseDelayMs(
  seed: number,
  opId: string,
  reason: PauseReason,
  timing: TimingConfig,
): number {
  const rng = rngFor(seed, 'pause-op', opId);
  const range = rangeForPause(reason, timing);
  const base = rng.range(range.minMs, range.maxMs);
  return base * timing.pauseScale;
}
