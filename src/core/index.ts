/**
 * Typegait core engine public API.
 *
 * Pure and deterministic: no ambient clocks, randomness, timers, DOM or
 * extension APIs.
 */

export type * from './types';

export { MAX_INPUT_CHARS, normalizeInput, countTextStats } from './text';
export { ENGINE_VERSION, ALGORITHM_VERSION, DEFAULT_TIMING, PROFILE_PRESETS, getTimingIssues } from './timing';
export { generatePlan } from './generate';
export { replayPlan, validatePlan } from './replay';
