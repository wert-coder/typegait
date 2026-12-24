/** Pure formatting helpers shared by the side panel components. */

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Compact display of a number for an input value (no floating point noise). */
export function numberToDraft(value: number): string {
  if (!Number.isFinite(value)) return '';
  return String(Math.round(value * 1e6) / 1e6);
}

/** mm:ss(.fff) representation used to pre-fill the duration input. */
export function formatDurationInput(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const totalMs = Math.round(ms);
  const minutes = Math.floor(totalMs / 60_000);
  const seconds = Math.floor((totalMs % 60_000) / 1000);
  const millis = totalMs % 1000;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (millis === 0) return `${mm}:${ss}`;
  return `${mm}:${ss}.${String(millis).padStart(3, '0').replace(/0+$/, '')}`;
}

/** ETA style m:ss (minutes are not zero-padded): 0:31, 12:05, 75:03. */
export function formatEta(ms: number): string {
  const totalSeconds = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Clock style mm:ss with zero-padded minutes, used for helpers/ranges. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Trims trailing zeros: 3 -> "3", 2.5 -> "2.5", 0.25 -> "0.25". */
export function formatSecondsCompact(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0';
  return String(Math.round(seconds * 1000) / 1000);
}

/** Countdown seconds with one decimal: 2.4. */
export function formatCountdown(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  return (Math.ceil(safe / 100) / 10).toFixed(1);
}

/** Live speed multiplier label: 1.00×, 0.85×. */
export function formatMultiplier(factor: number): string {
  const safe = Number.isFinite(factor) ? factor : 1;
  return `${safe.toFixed(2)}×`;
}

/** Formats a pause delay for the pin input (whole milliseconds unless pinned). */
export function formatDelayMs(ms: number): string {
  if (!Number.isFinite(ms)) return '0';
  return String(Math.round(ms));
}

export function formatInteger(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  const text = String(error ?? '').trim();
  return text || 'Something went wrong.';
}
