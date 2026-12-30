/** Inline SVG icons (no external assets, no network). */

interface IconProps {
  class?: string;
}

export function LogoMark({ class: cls }: IconProps) {
  return (
    <svg class={cls ?? 'logo-mark'} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect class="logo-mark__tile" x="1" y="1" width="30" height="30" rx="8" />
      <path class="logo-mark__t" d="M8 8.6h16v3.7h-6.1v11.9h-3.8V12.3H8V8.6Z" />
      <rect class="logo-mark__cursor" x="19.6" y="19.6" width="5.2" height="5.2" rx="1.1" />
    </svg>
  );
}

function baseProps(cls: string | undefined): { class: string; viewBox: string; fill: string; stroke: string; 'stroke-width': number; 'stroke-linecap': 'round'; 'stroke-linejoin': 'round'; 'aria-hidden': 'true'; focusable: 'false' } {
  return {
    class: cls ?? 'icon',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  };
}

export function LockIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" />
      <path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7" />
      <circle cx="12" cy="15.2" r="1.15" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ClearIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function DiceIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <rect x="4" y="4" width="16" height="16" rx="3.6" />
      <circle cx="8.6" cy="8.6" r="1.05" fill="currentColor" stroke="none" />
      <circle cx="15.4" cy="8.6" r="1.05" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.05" fill="currentColor" stroke="none" />
      <circle cx="8.6" cy="15.4" r="1.05" fill="currentColor" stroke="none" />
      <circle cx="15.4" cy="15.4" r="1.05" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function AlertIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M12 4.2 21 19.4H3L12 4.2Z" />
      <path d="M12 10v4.2" />
      <circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function InfoIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5" />
      <circle cx="12" cy="8" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function PlayIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M8 5.4v13.2L19 12 8 5.4Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function PauseIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <rect x="6.5" y="5.5" width="3.6" height="13" rx="1.2" fill="currentColor" stroke="none" />
      <rect x="13.9" y="5.5" width="3.6" height="13" rx="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function StopIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ResetIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M4.8 12a7.2 7.2 0 1 0 2.2-5.2" />
      <path d="M4.6 4.6v4.2h4.2" />
    </svg>
  );
}

export function PinIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M9.2 4.5h5.6l-.9 5 2.9 2.9v1.4H7.2v-1.4l2.9-2.9-.9-5Z" />
      <path d="M12 13.8v5.7" />
    </svg>
  );
}

export function ChevronIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M6 9.5l6 6 6-6" />
    </svg>
  );
}

export function BoltIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M13 3.5 5.8 13.2h5.1L10 20.5l8.2-10.3h-5.4l.2-6.7Z" />
    </svg>
  );
}

export function RewindIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M4 9.5h9.2a5 5 0 0 1 0 10H8.4" />
      <path d="M7.4 5.8 3.7 9.5l3.7 3.7" />
    </svg>
  );
}

export function TypoIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M5 18.5 10.2 6h1.6L17 18.5" />
      <path d="M7.2 14.2h7.6" />
      <path d="M19 5.5l1.8 2.4M20.8 5.5 19 7.9" />
    </svg>
  );
}

export function CheckIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M5.2 12.6l4.3 4.3L18.9 7.4" />
    </svg>
  );
}

export function SettingsIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M12 3.3v2.2M12 18.5v2.2M4.8 7.5l1.9 1.1M17.3 15.4l1.9 1.1M4.8 16.5l1.9-1.1M17.3 8.6l1.9-1.1" />
    </svg>
  );
}

export function BackIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <path d="M14.5 6 8.5 12l6 6" />
    </svg>
  );
}

export function TargetIcon({ class: cls }: IconProps) {
  return (
    <svg {...baseProps(cls)}>
      <circle cx="12" cy="12" r="6.5" />
      <path d="M12 2.8v3.2M12 18v3.2M2.8 12H6M18 12h3.2" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}
