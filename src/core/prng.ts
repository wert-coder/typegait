/**
 * Deterministic seeded PRNG and sampling helpers.
 *
 * Pure and deterministic: no ambient clocks, no platform randomness. All
 * randomness is derived from string hashes (FNV-1a + murmur-style finaliser)
 * feeding mulberry32.
 */

export function hashString(input: string): number {
  // Two independent FNV-1a passes mixed into one unsigned 32-bit value.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9 ^ 0x85ebca6b;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  h1 ^= input.length;
  h2 ^= input.length;
  h2 = Math.imul(h2 ^ (h2 >>> 16), 0x7feb352d);
  h2 = Math.imul(h2 ^ (h2 >>> 15), 0x846ca68b);
  h2 ^= h2 >>> 16;
  return (h1 ^ h2) >>> 0;
}

/** Combine domain-separated parts into one 32-bit seed. */
export function seedFrom(...parts: Array<string | number>): number {
  return hashString(parts.map((p) => String(p)).join('\u241f'));
}

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
  /** Uniform integer in [minInclusive, maxInclusive]. */
  rangeInt(minInclusive: number, maxInclusive: number): number;
  /** Uniform float in [minInclusive, maxInclusive]. */
  range(minInclusive: number, maxInclusive: number): number;
  /** Approximately standard normal via Box-Muller (clamped to +/-3.5). */
  normal(): number;
  /** Pick one element from a non-empty array. */
  pick<T>(items: readonly T[]): T;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(maxExclusive: number): number {
      if (!(maxExclusive > 0)) return 0;
      return Math.min(maxExclusive - 1, Math.floor(next() * maxExclusive));
    },
    rangeInt(minInclusive: number, maxInclusive: number): number {
      const lo = Math.ceil(minInclusive);
      const hi = Math.floor(maxInclusive);
      if (hi <= lo) return lo;
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    range(minInclusive: number, maxInclusive: number): number {
      if (maxInclusive <= minInclusive) return minInclusive;
      return minInclusive + next() * (maxInclusive - minInclusive);
    },
    normal(): number {
      let u1 = next();
      if (u1 <= 1e-12) u1 = 1e-12;
      const u2 = next();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      return Math.max(-3.5, Math.min(3.5, z));
    },
    pick<T>(items: readonly T[]): T {
      const idx = Math.min(items.length - 1, Math.floor(next() * items.length));
      const value = items[idx];
      if (value === undefined) throw new Error('Cannot pick from an empty collection.');
      return value;
    },
  };
}

/** Deterministic RNG derived from domain parts (seed + labels). */
export function rngFor(seed: number, ...parts: Array<string | number>): Rng {
  return createRng(seedFrom(seed, ...parts));
}

export function clamp(value: number, lo: number, hi: number): number {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}
