import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as core from '../../src/core';

const CORE_DIR = fileURLToPath(new URL('../../src/core', import.meta.url));

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('core purity', () => {
  it('exports the full public API from src/core/index.ts', () => {
    expect(typeof core.ENGINE_VERSION).toBe('string');
    expect(typeof core.ALGORITHM_VERSION).toBe('string');
    expect(core.MAX_INPUT_CHARS).toBe(50_000);
    expect(typeof core.DEFAULT_TIMING).toBe('object');
    expect(Array.isArray(core.PROFILE_PRESETS)).toBe(true);
    expect(typeof core.normalizeInput).toBe('function');
    expect(typeof core.countTextStats).toBe('function');
    expect(typeof core.getTimingIssues).toBe('function');
    expect(typeof core.generatePlan).toBe('function');
    expect(typeof core.replayPlan).toBe('function');
    expect(typeof core.validatePlan).toBe('function');
  });

  it('contains no ambient clocks, randomness, timers, DOM or browser extension APIs', () => {
    const files = readdirSync(CORE_DIR).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    const forbidden: Array<[string, RegExp]> = [
      ['Date', /\bDate\b/],
      ['Math.random', /Math\.random/],
      ['setTimeout', /\bsetTimeout\b/],
      ['setInterval', /\bsetInterval\b/],
      ['setImmediate', /\bsetImmediate\b/],
      ['requestAnimationFrame', /\brequestAnimationFrame\b/],
      ['performance', /\bperformance\b/],
      ['window', /\bwindow\b/],
      ['document', /\bdocument\b/],
      ['chrome', /\bchrome\b/],
      ['localStorage', /\blocalStorage\b/],
      ['sessionStorage', /\bsessionStorage\b/],
      ['fetch', /\bfetch\b/],
      ['XMLHttpRequest', /\bXMLHttpRequest\b/],
      ['crypto', /\bcrypto\b/],
      ['process', /\bprocess\b/],
      ['require', /\brequire\s*\(/],
      ['dynamic import', /\bimport\s*\(/],
    ];
    const violations: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(join(CORE_DIR, file), 'utf8'));
      for (const [name, pattern] of forbidden) {
        if (pattern.test(code)) violations.push(`${file}: ${name}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('does not import from UI, content, background or Node modules', () => {
    const files = readdirSync(CORE_DIR).filter((name) => name.endsWith('.ts'));
    const violations: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(join(CORE_DIR, file), 'utf8'));
      const specifiers = [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]!);
      for (const specifier of specifiers) {
        if (!specifier.startsWith('./')) violations.push(`${file}: ${specifier}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
