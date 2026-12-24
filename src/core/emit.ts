import type {
  EventKind,
  HumanEvent,
  OpRole,
  PauseReason,
  TimingConfig,
} from './types';
import type { EventPlanResult, MistakePlan, RewindPlan } from './events';
import type { StructuralPauseSpec } from './pauses';
import {
  sampleBackspaceDelayMs,
  samplePauseDelayMs,
  sampleTypeDelayMs,
} from './sampling';
import type { GraphemeAtom } from './text';

export interface RawTypeOp {
  kind: 'type';
  id: string;
  text: string;
  role: OpRole;
  eventId?: string;
  /** Raw sampled delay before solving/pins. */
  rawDelayMs: number;
}

export interface RawBackspaceOp {
  kind: 'backspace';
  id: string;
  role: 'correction' | 'rewind';
  eventId: string;
  rawDelayMs: number;
}

export interface RawPauseOp {
  kind: 'pause';
  id: string;
  reason: PauseReason;
  eventId?: string;
  rawDelayMs: number;
}

export type RawOp = RawTypeOp | RawBackspaceOp | RawPauseOp;

export interface EmitResult {
  ops: RawOp[];
  events: HumanEvent[];
}

/**
 * Expand the canonical target atoms plus planned events into the sequential
 * op stream. Disabled events emit only clean target typing for their span and
 * list no opIds. Pins are not applied here (the solver handles them).
 */
export function emitOps(
  atoms: readonly GraphemeAtom[],
  eventPlan: EventPlanResult,
  structuralPauses: ReadonlyMap<number, StructuralPauseSpec>,
  timing: TimingConfig,
  seed: number,
  disabled: ReadonlySet<string>,
): EmitResult {
  const ops: RawOp[] = [];
  const n = atoms.length;
  const opIdsByEvent = new Map<string, string[]>();

  const registerEventOp = (id: string, eventId: string | undefined): void => {
    if (!eventId) return;
    let list = opIdsByEvent.get(eventId);
    if (!list) {
      list = [];
      opIdsByEvent.set(eventId, list);
    }
    list.push(id);
  };

  const pushType = (id: string, text: string, role: OpRole, eventId?: string): void => {
    const rawDelayMs = sampleTypeDelayMs(seed, id, text, role, timing);
    const op: RawTypeOp = { kind: 'type', id, text, role, rawDelayMs };
    if (eventId !== undefined) op.eventId = eventId;
    ops.push(op);
    registerEventOp(id, eventId);
  };

  const pushBackspace = (id: string, role: 'correction' | 'rewind', eventId: string): void => {
    const rawDelayMs = sampleBackspaceDelayMs(seed, id, timing);
    ops.push({ kind: 'backspace', id, role, eventId, rawDelayMs });
    registerEventOp(id, eventId);
  };

  const pushPause = (id: string, reason: PauseReason, eventId?: string): void => {
    const rawDelayMs = samplePauseDelayMs(seed, id, reason, timing);
    const op: RawPauseOp = { kind: 'pause', id, reason, rawDelayMs };
    if (eventId !== undefined) op.eventId = eventId;
    ops.push(op);
    registerEventOp(id, eventId);
  };

  const consumedPauseAnchors = new Set<number>();
  const emitStructuralBefore = (atomIndex: number): void => {
    if (consumedPauseAnchors.has(atomIndex)) return;
    consumedPauseAnchors.add(atomIndex);
    const spec = structuralPauses.get(atomIndex);
    if (spec) pushPause(spec.id, spec.reason);
  };
  const flushStructuralRange = (fromInclusive: number, toExclusive: number): void => {
    for (let k = fromInclusive; k < toExclusive; k++) emitStructuralBefore(k);
  };

  const emitTargetAtom = (i: number): void => {
    pushType(`t:${i}`, atoms[i]!.text, 'target');
  };

  const emitMistakeTypo = (m: MistakePlan): void => {
    for (let k = 0; k < m.wrongAtoms.length; k++) {
      pushType(`${m.id}:typo:${k}`, m.wrongAtoms[k]!, 'typo', m.id);
    }
  };

  const emitMistakeCorrection = (m: MistakePlan): void => {
    pushPause(`${m.id}:notice`, 'notice', m.id);
    const wrongCount = m.wrongAtoms.length;
    // Immediate: undo exactly the wrongly typed atoms, then retype the target slice.
    // Delayed: undo the forward suffix typed since the typo plus the wrongly typed
    // atoms (wordEnd - q + wrongCount), then retype from p through word end.
    const count = m.immediate ? wrongCount : m.wordEnd - m.q + wrongCount;
    const retypeStart = m.p;
    const retypeEnd = m.immediate ? m.q : m.wordEnd;
    for (let k = 0; k < count; k++) {
      pushBackspace(`${m.id}:bs:${k}`, 'correction', m.id);
    }
    let k = 0;
    for (let a = retypeStart; a < retypeEnd; a++) {
      pushType(`${m.id}:retype:${k++}`, atoms[a]!.text, 'retype', m.id);
    }
  };

  const emitRewindTail = (rw: RewindPlan): void => {
    pushPause(`${rw.id}:notice`, 'notice', rw.id);
    const length = rw.end - rw.start;
    for (let k = 0; k < length; k++) {
      pushBackspace(`${rw.id}:bs:${k}`, 'rewind', rw.id);
    }
    for (let k = 0; k < length; k++) {
      pushType(`${rw.id}:retype:${k}`, atoms[rw.start + k]!.text, 'retype', rw.id);
    }
  };

  const rewindByStart = new Map<number, RewindPlan>();
  for (const rw of eventPlan.rewinds) rewindByStart.set(rw.start, rw);
  const mistakeByStart = new Map<number, MistakePlan>();
  for (const m of eventPlan.mistakes) mistakeByStart.set(m.p, m);

  let i = 0;
  let delayed: MistakePlan | null = null;
  while (i < n) {
    const rw = rewindByStart.get(i);
    if (rw) {
      for (let k = rw.start; k < rw.end; k++) {
        emitStructuralBefore(k);
        emitTargetAtom(k);
      }
      if (!disabled.has(rw.id)) emitRewindTail(rw);
      i = rw.end;
      continue;
    }

    emitStructuralBefore(i);
    const m = mistakeByStart.get(i);
    if (m && !disabled.has(m.id)) {
      flushStructuralRange(m.p + 1, m.q);
      emitMistakeTypo(m);
      if (m.immediate) {
        emitMistakeCorrection(m);
        i = m.q;
      } else {
        delayed = m;
        i = m.q;
        if (i === m.wordEnd) {
          emitMistakeCorrection(m);
          delayed = null;
        }
      }
      continue;
    }

    // Normal clean target atom (also covers atoms of disabled mistake events).
    emitTargetAtom(i);
    i++;
    if (delayed && i === delayed.wordEnd) {
      emitMistakeCorrection(delayed);
      delayed = null;
    }
  }

  const events: HumanEvent[] = [];
  for (const event of eventPlan.all) {
    const enabled = !disabled.has(event.id);
    const kind: EventKind = event.kind === 'mistake' ? 'mistake' : 'rewind';
    events.push({
      id: event.id,
      kind,
      label: event.label,
      enabled,
      opIds: enabled ? (opIdsByEvent.get(event.id) ?? []) : [],
    });
  }

  return { ops, events };
}
