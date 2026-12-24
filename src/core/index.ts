/**
 * Typegait core engine public API.
 *
 * Pure and deterministic: no ambient clocks, randomness, timers, DOM or
 * extension APIs.
 */

export type * from './types';

export { MAX_INPUT_CHARS, normalizeInput, countTextStats } from './text';
export {
  ENGINE_VERSION,
  ALGORITHM_VERSION,
  WPM_MIN,
  WPM_MAX,
  DURATION_MIN_MS,
  DURATION_MAX_MS,
  COUNTDOWN_MIN_SEC,
  COUNTDOWN_MAX_SEC,
  MISTAKE_RATE_MIN,
  MISTAKE_RATE_MAX,
  REWRITE_RATE_MIN,
  REWRITE_RATE_MAX,
  PAUSE_SCALE_MIN,
  PAUSE_SCALE_MAX,
  DEFAULT_TIMING,
  PROFILE_PRESETS,
  getTimingIssues,
} from './timing';
export { generatePlan } from './generate';
export { replayPlan, validatePlan } from './replay';
