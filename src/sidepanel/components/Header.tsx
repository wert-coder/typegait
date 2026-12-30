import type { ComponentChildren } from 'preact';
import { LockIcon, LogoMark } from './Icons';

interface HeaderProps {
  /** Status pill text; omitted in settings. */
  statusLabel?: string;
  /** Phase attribute on the pill for the session-phase readers. */
  statusPhase?: string;
  /** Optional right-side action(s) after the local chip. */
  children?: ComponentChildren;
}

/** Shared top bar: brand, local-only chip, and optional status/actions. */
export function Header({ statusLabel, statusPhase, children }: HeaderProps) {
  return (
    <header class="topbar">
      <div class="brand">
        <LogoMark class="brand__mark" />
        <h1 class="brand__name">Typegait</h1>
      </div>
      <div class="topbar__right">
        {statusLabel && (
          <span
            class="status-pill"
            data-testid="status-pill"
            data-phase={statusPhase}
            role="status"
            aria-live="polite"
          >
            {statusLabel}
          </span>
        )}
        <span class="local-chip" title="Nothing leaves this browser">
          <LockIcon class="icon icon--xs" />
          <span>Local</span>
        </span>
        {children}
      </div>
    </header>
  );
}
