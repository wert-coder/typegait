/**
 * Typegait core types.
 *
 * This file is the shared contract between the deterministic planning engine,
 * the side panel UI, and the content-script scheduler. The engine is pure:
 * no DOM, no clocks, no chrome APIs, no network.
 */

export type TimingMode = 'wpm' | 'duration';

export interface RangeMs {
  minMs: number;
  maxMs: number;
}

export interface TimingConfig {
  mode: TimingMode;
  /** Active typing speed target used when mode is "wpm". Final chars / 5 per minute over active time. */
  targetWpm: number;
  /** Total typing schedule target in ms (excluding countdown) used when mode is "duration". */
  targetDurationMs: number;
  /** Runtime countdown before the target is captured. Not part of plan delays. */
  countdownSec: number;
  /** Expected simulated mistakes per 100 input characters. Set 0 to disable. */
  mistakeRatePer100Chars: number;
  /** Expected phrase rewinds per 100 input words. Set 0 to disable. */
  rewriteRatePer100Words: number;
  /** 0..1 share of mistakes corrected immediately instead of at word end. */
  immediateCorrectionRatio: number;
  /** 0..1 rhythm variation. 0 is nearly metronomic; 1 is strongly jittered. */
  rhythmVariation: number;
  /** Global multiplier applied to sampled pauses. */
  pauseScale: number;
  /** Multiplier applied to punctuation and uppercase key delays. */
  punctuationSlowdown: number;
  /** Clamp bounds for normal character typing delays. */
  activeDelayBoundsMs: RangeMs;
  /** Raw sampled range for backspace key intervals. */
  backspaceIntervalMs: RangeMs;
  /** Raw sampled range for the pause before a correction starts. */
  detectionDelayMs: RangeMs;
  /** Base pause ranges. */
  commaPauseMs: RangeMs;
  sentencePauseMs: RangeMs;
  paragraphPauseMs: RangeMs;
  /** Occasional long distraction pauses. */
  distractionPauseMs: RangeMs;
  distractionRatePer100Words: number;
  /**
   * While the session is running (countdown, active typing, or paused), block
   * physical keydowns in the page from reaching the page or the locked field.
   * Extension shortcuts (pause/continue, emergency stop) and HUD controls stay
   * usable. When false, physical typing aborts the session instead.
   */
  lockKeyboard: boolean;
  /**
   * Instant mode: run the full deterministic plan (including mistakes,
   * backspaces, corrections, rewinds and pauses) as fast as the browser
   * allows, with every op delay treated as zero. Omitted or false keeps
   * normal WPM/duration pacing.
   */
  instant?: boolean;
}

export interface NormalizedInput {
  text: string;
  warnings: string[];
}

export interface TextStats {
  chars: number;
  graphemes: number;
  words: number;
  lines: number;
  hasTabs: boolean;
  hasNewlines: boolean;
  trailingNewline: boolean;
}

export type OpRole = 'target' | 'typo' | 'retype';

export type PauseReason =
  | 'comma'
  | 'sentence'
  | 'paragraph'
  | 'distraction'
  | 'notice';

export interface BaseOp {
  /** Deterministic semantic id. Pause ids stay stable when unrelated events are toggled. */
  id: string;
  /** Milliseconds to wait before executing this op. For pauses, this is the pause duration. */
  delayMs: number;
  /** True when a user pinned this exact delay. Pinned delays survive retiming and live speed trim. */
  pinned?: boolean;
}

export interface TypeOp extends BaseOp {
  kind: 'type';
  /** Exactly one grapheme cluster. Protected graphemes are never deleted by the engine. */
  text: string;
  role: OpRole;
  eventId?: string;
}

export interface BackspaceOp extends BaseOp {
  kind: 'backspace';
  /** Always deletes exactly one atom. The engine only emits backspaces inside safe ASCII runs. */
  role: 'correction' | 'rewind';
  eventId: string;
}

export interface PauseOp extends BaseOp {
  kind: 'pause';
  reason: PauseReason;
  eventId?: string;
}

export type PlanOp = TypeOp | BackspaceOp | PauseOp;

export type EventKind = 'mistake' | 'rewind';

export interface HumanEvent {
  id: string;
  kind: EventKind;
  /** Short human-readable description for the timeline, never page data. */
  label: string;
  /** False when the user disabled this event. Disabled events are not emitted into ops. */
  enabled: boolean;
  /** Ids of ops that belong to this event in the current plan. */
  opIds: string[];
}

export interface PlanStats {
  chars: number;
  graphemes: number;
  words: number;
  ops: number;
  typeOps: number;
  backspaceOps: number;
  pauseOps: number;
  /** Number of enabled mistake events. */
  mistakes: number;
  /** Number of enabled rewind events. */
  rewinds: number;
  totalDelayMs: number;
  activeDelayMs: number;
  pauseDelayMs: number;
  activeWpm: number;
  wallWpm: number;
  feasible: boolean;
  feasibleMinMs: number;
  feasibleMaxMs: number;
  infeasibleReason?: string;
}

export interface PlanRequest {
  text: string;
  timing: TimingConfig;
  seed: number;
  disabledEventIds?: string[];
  pins?: Record<string, number>;
}

export interface Plan {
  engineVersion: string;
  algorithmVersion: string;
  text: string;
  seed: number;
  timing: TimingConfig;
  ops: PlanOp[];
  events: HumanEvent[];
  disabledEventIds: string[];
  pins: Record<string, number>;
  stats: PlanStats;
  warnings: string[];
}

export interface PlanValidation {
  ok: boolean;
  replayed: string;
  errors: string[];
}

export type ProfileId =
  | 'casual'
  | 'average'
  | 'fast'
  | 'turbo'
  | 'warp'
  | 'lightspeed'
  | 'instant'
  | 'careful'
  | 'distracted'
  | 'custom';

export interface ProfilePreset {
  id: Exclude<ProfileId, 'custom'>;
  label: string;
  description: string;
  timing: TimingConfig;
}
