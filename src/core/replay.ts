import type { Plan, PlanOp, PlanValidation } from './types';
import { isSafeAtom, segmentGraphemes } from './text';

/**
 * Apply `type` (append one grapheme) and `backspace` (pop one grapheme);
 * pauses are timed ops that do not change the text. Throws on backspace
 * underflow or malformed ops.
 */
export function replayPlan(plan: Pick<Plan, 'ops'>): string {
  const ops = plan?.ops;
  if (!Array.isArray(ops)) throw new Error('Plan ops must be an array.');
  const stack: string[] = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i] as PlanOp | undefined;
    if (!op || typeof op !== 'object') throw new Error(`Malformed op at index ${i}.`);
    if (op.kind === 'type') {
      if (typeof op.text !== 'string' || op.text.length === 0) {
        throw new Error(`Type op at index ${i} has empty text.`);
      }
      stack.push(op.text);
    } else if (op.kind === 'backspace') {
      if (stack.length === 0) {
        throw new Error(`Backspace underflow at op ${op.id ?? `#${i}`}.`);
      }
      stack.pop();
    } else if (op.kind === 'pause') {
      // Timed op only; no text effect.
    } else {
      throw new Error(`Unknown op kind at index ${i}.`);
    }
  }
  return stack.join('');
}

/**
 * Validate a plan: unique non-empty op ids, finite non-negative delays,
 * single-grapheme type ops, exact replay, no empty plan, no backspace
 * underflow and no backspace that deletes a protected atom.
 */
export function validatePlan(plan: Plan): PlanValidation {
  const errors: string[] = [];
  if (!plan || typeof plan !== 'object') {
    return { ok: false, replayed: '', errors: ['Plan is not an object.'] };
  }
  const ops = (plan as Plan).ops;
  const stack: string[] = [];
  if (!Array.isArray(ops)) {
    errors.push('Plan ops must be an array.');
  } else {
    if (ops.length === 0) errors.push('Plan has no ops.');
    const seen = new Set<string>();
    for (let index = 0; index < ops.length; index++) {
      const op = ops[index] as PlanOp | undefined;
      if (!op || typeof op !== 'object') {
        errors.push(`Op at index ${index} is not an object.`);
        continue;
      }
      if (typeof op.id !== 'string' || op.id.length === 0) {
        errors.push(`Op at index ${index} is missing a non-empty id.`);
      } else if (seen.has(op.id)) {
        errors.push(`Duplicate op id "${op.id}" at index ${index}.`);
      } else {
        seen.add(op.id);
      }
      const label = typeof op.id === 'string' && op.id.length > 0 ? `"${op.id}"` : `#${index}`;
      if (typeof op.delayMs !== 'number' || !Number.isFinite(op.delayMs)) {
        errors.push(`Op ${label} has a non-finite delay.`);
      } else if (op.delayMs < 0) {
        errors.push(`Op ${label} has a negative delay (${op.delayMs}).`);
      }
      if (op.kind === 'type') {
        if (typeof op.text !== 'string' || op.text.length === 0) {
          errors.push(`Type op ${label} has empty text.`);
          continue;
        }
        const count = segmentGraphemes(op.text).length;
        if (count !== 1) {
          errors.push(`Type op ${label} must contain exactly one grapheme (found ${count}).`);
        }
        stack.push(op.text);
      } else if (op.kind === 'backspace') {
        if (stack.length === 0) {
          errors.push(`Backspace underflow at op ${label}.`);
          continue;
        }
        const removed = stack.pop()!;
        if (!isSafeAtom(removed)) {
          errors.push(`Backspace op ${label} would delete protected atom ${JSON.stringify(removed)}.`);
        }
      } else if (op.kind === 'pause') {
        // Timed op only.
      } else {
        errors.push(`Op ${label} has unknown kind ${JSON.stringify((op as { kind?: unknown }).kind)}.`);
      }
    }
  }
  const replayed = stack.join('');
  const expected = typeof plan.text === 'string' ? plan.text : '';
  if (replayed !== expected) {
    errors.push('Replayed text does not match plan text.');
  }
  return { ok: errors.length === 0, replayed, errors };
}
