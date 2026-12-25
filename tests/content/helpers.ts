import { vi } from 'vitest';
import type { BackspaceOp, PauseOp, Plan, PlanOp, TypeOp } from '../../src/core/types';
import type { ArmMessage, SessionState, StateMessage } from '../../src/shared/messages';
import type { ContentController } from '../../src/content/controller';

export interface ChromeMock {
  chrome: {
    runtime: {
      sendMessage: ReturnType<typeof vi.fn>;
      onMessage: { addListener: ReturnType<typeof vi.fn> };
    };
  };
  allMessages: unknown[];
  listeners: Array<(message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => unknown>;
}

/** Installs a mock chrome.runtime that records sendMessage payloads and listeners. */
export function installChromeMock(): ChromeMock {
  const allMessages: unknown[] = [];
  const listeners: ChromeMock['listeners'] = [];
  const sendMessage = vi.fn((message: unknown) => {
    allMessages.push(message);
    return Promise.resolve(undefined);
  });
  const addListener = vi.fn((fn: ChromeMock['listeners'][number]) => {
    listeners.push(fn);
  });
  const chrome = {
    runtime: {
      sendMessage,
      onMessage: { addListener },
    },
  };
  (globalThis as { chrome?: unknown }).chrome = chrome;
  return { chrome, allMessages, listeners };
}

export function stateMessages(mock: ChromeMock): SessionState[] {
  const states: SessionState[] = [];
  for (const message of mock.allMessages) {
    if (message && typeof message === 'object' && (message as StateMessage).type === 'TG_STATE') {
      const state = (message as StateMessage).state;
      if (state) states.push(state);
    }
  }
  return states;
}

export function lastState(mock: ChromeMock): SessionState | undefined {
  const states = stateMessages(mock);
  return states[states.length - 1];
}

let opSeq = 0;

export function resetOpSeq(): void {
  opSeq = 0;
}

export function typeOp(text: string, delayMs: number, extra: Partial<TypeOp> = {}): TypeOp {
  opSeq += 1;
  return { id: `op-${opSeq}`, kind: 'type', text, role: 'target', delayMs, ...extra };
}

export function backspaceOp(
  delayMs: number,
  role: 'correction' | 'rewind' = 'correction',
  extra: Partial<BackspaceOp> = {},
): BackspaceOp {
  opSeq += 1;
  return {
    ...extra,
    id: `op-${opSeq}`,
    kind: 'backspace',
    role,
    delayMs,
    eventId: extra.eventId ?? `evt-${opSeq}`,
  };
}

export function pauseOp(delayMs: number, options: { pinned?: boolean; reason?: PauseOp['reason'] } = {}): PauseOp {
  opSeq += 1;
  return {
    id: `op-${opSeq}`,
    kind: 'pause',
    reason: options.reason ?? 'comma',
    delayMs,
    ...(options.pinned ? { pinned: true } : {}),
  };
}

export function replayOps(ops: PlanOp[]): string {
  let text = '';
  for (const op of ops) {
    if (op.kind === 'type') text += op.text;
    else if (op.kind === 'backspace') text = Array.from(text).slice(0, -1).join('');
  }
  return text;
}

export function makePlan(ops: PlanOp[], text?: string, timing?: Partial<Plan['timing']>): Plan {
  return {
    engineVersion: 'test',
    algorithmVersion: 'test',
    text: text ?? replayOps(ops),
    seed: 1,
    timing: (timing ?? {}) as Plan['timing'],
    ops,
    events: [],
    disabledEventIds: [],
    pins: {},
    stats: {} as Plan['stats'],
    warnings: [],
  };
}

export function armMessage(
  ops: PlanOp[],
  options: {
    countdownMs?: number;
    sessionId?: string;
    text?: string;
    timing?: Partial<Plan['timing']>;
  } = {},
): ArmMessage {
  return {
    type: 'TG_ARM',
    plan: makePlan(ops, options.text, options.timing),
    countdownMs: options.countdownMs ?? 1000,
    sessionId: options.sessionId ?? 'sess-1',
  };
}

export interface CallResult {
  returned: boolean | undefined;
  responded: boolean;
  response: unknown;
}

export function send(controller: ContentController, message: unknown): CallResult {
  let returned: boolean | undefined;
  let responded = false;
  let response: unknown;
  returned = controller.handleMessage(message, (value?: unknown) => {
    responded = true;
    response = value;
  });
  return { returned, responded, response };
}

/** Creates a text-ish input, appends it to body, focuses it, returns it. */
export function addInput(options: { id?: string; type?: string; value?: string; focus?: boolean } = {}): HTMLInputElement {
  const input = document.createElement('input');
  input.id = options.id ?? 'target-input';
  if (options.type !== undefined) input.type = options.type;
  else input.type = 'text';
  if (options.value !== undefined) input.value = options.value;
  document.body.appendChild(input);
  if (options.focus !== false) input.focus();
  return input;
}

export function addTextarea(options: { id?: string; value?: string; focus?: boolean } = {}): HTMLTextAreaElement {
  const el = document.createElement('textarea');
  el.id = options.id ?? 'target-textarea';
  if (options.value !== undefined) el.value = options.value;
  document.body.appendChild(el);
  if (options.focus !== false) el.focus();
  return el;
}

export function addContentEditable(options: { id?: string; text?: string; html?: string; focus?: boolean } = {}): HTMLDivElement {
  const el = document.createElement('div');
  el.id = options.id ?? 'target-ce';
  el.setAttribute('contenteditable', 'true');
  // tabindex makes the element programmatically focusable in jsdom as well.
  el.setAttribute('tabindex', '0');
  if (options.html !== undefined) el.innerHTML = options.html;
  else el.textContent = options.text ?? '';
  document.body.appendChild(el);
  if (options.focus !== false) el.focus();
  return el;
}

export function setCaretInEditable(el: HTMLElement, textOffset: number): void {
  const doc = el.ownerDocument;
  const range = doc.createRange();
  let remaining = textOffset;
  const walker = doc.createTreeWalker(el, 4);
  let node = walker.nextNode();
  let placed = false;
  while (node) {
    const len = node.nodeValue?.length ?? 0;
    if (remaining <= len) {
      range.setStart(node, remaining);
      range.collapse(true);
      placed = true;
      break;
    }
    remaining -= len;
    node = walker.nextNode();
  }
  if (!placed) {
    range.setStart(el, el.childNodes.length);
    range.collapse(true);
  }
  const sel = window.getSelection();
  if (!sel) throw new Error('No selection available');
  sel.removeAllRanges();
  sel.addRange(range);
}

function implSymbol(value: object): symbol | undefined {
  return Object.getOwnPropertySymbols(value).find((sym) => String(sym) === 'Symbol(impl)');
}

/**
 * Creates a keydown event. jsdom's public EventTarget.dispatchEvent always
 * resets isTrusted to false, so trusted events must be dispatched through
 * `dispatchKeydown` (which uses jsdom's internal EventTargetImpl._dispatch).
 */
export function trustedKeydown(init: KeyboardEventInit & { trusted?: boolean } = {}): KeyboardEvent {
  const { trusted, ...rest } = init;
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, composed: true, ...rest });
  if (trusted !== false) {
    const sym = implSymbol(event);
    if (sym) {
      const impl = (event as unknown as Record<symbol, { isTrusted?: boolean }>)[sym];
      if (impl) impl.isTrusted = true;
    }
  }
  return event;
}

/**
 * Dispatches a keydown so listeners observe `isTrusted === true` in jsdom and
 * returns the event so tests can inspect defaultPrevented / propagation.
 */
export function dispatchKeydownEvent(
  target: EventTarget,
  init: KeyboardEventInit & { trusted?: boolean } = {},
): KeyboardEvent {
  const event = trustedKeydown(init);
  if (init.trusted === false) {
    target.dispatchEvent(event);
    return event;
  }
  const targetSym = implSymbol(target);
  const eventSym = implSymbol(event);
  if (targetSym && eventSym) {
    const targetImpl = (target as unknown as Record<symbol, { _dispatch?: (ev: unknown) => boolean }>)[targetSym];
    const eventImpl = (event as unknown as Record<symbol, unknown>)[eventSym];
    if (targetImpl && typeof targetImpl._dispatch === 'function') {
      targetImpl._dispatch(eventImpl);
      return event;
    }
  }
  target.dispatchEvent(event);
  return event;
}

/** Dispatches a keydown so listeners observe `isTrusted === true` in jsdom. */
export function dispatchKeydown(
  target: EventTarget,
  init: KeyboardEventInit & { trusted?: boolean } = {},
): boolean {
  return !dispatchKeydownEvent(target, init).defaultPrevented;
}

export function setDocumentVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  Object.defineProperty(document, 'hidden', { value: state === 'hidden', configurable: true });
}

export function cleanupDom(): void {
  document.getElementById('typegait-hud-host')?.remove();
  document.body.innerHTML = '';
}
