#!/usr/bin/env node
/**
 * Packages the built extension in dist/ as release/typegait-<version>.zip.
 *
 * Run after `node scripts/build.mjs`. Uses the system `zip` binary with -X
 * (no extra file attributes) and excludes .DS_Store. No network access.
 */

import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const RELEASE = join(ROOT, 'release');

function fail(message) {
  console.error(`Package failed: ${message}`);
  process.exit(1);
}

async function exists(path) {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function main() {
  if (!(await exists(join(DIST, 'manifest.json')))) {
    fail('dist/manifest.json not found. Run "node scripts/build.mjs" first.');
  }

  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(DIST, 'manifest.json'), 'utf8'));
  } catch (error) {
    fail(`dist/manifest.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  const version = manifest?.version;
  if (typeof version !== 'string' || !/^[0-9A-Za-z._-]+$/.test(version)) {
    fail('dist/manifest.json has a missing or unsafe version string');
  }

  // Sanity-check that the expected bundles were built.
  const expected = ['background.js', 'content.js', 'sidepanel.js', 'sidepanel.html', 'popup.html'];
  const missing = [];
  for (const name of expected) {
    if (!(await exists(join(DIST, name)))) missing.push(`dist/${name}`);
  }
  if (missing.length > 0) {
    fail(`build output is incomplete (missing ${missing.join(', ')}). Run "node scripts/build.mjs" first.`);
  }

  await mkdir(RELEASE, { recursive: true });
  const zipName = `typegait-${version}.zip`;
  const zipPath = join(RELEASE, zipName);

  // zip updates an existing archive; start from a clean file.
  await rm(zipPath, { force: true });

  const args = [
    '-r',
    '-X',
    '-q',
    zipPath,
    '.',
    '-x',
    '*.DS_Store',
    '-x',
    '*/.DS_Store',
    '-x',
    '.DS_Store',
  ];

  try {
    execFileSync('zip', args, { cwd: DIST, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') {
      fail('the system "zip" command was not found in PATH');
    }
    const stderr = error && typeof error === 'object' && 'stderr' in error ? String(error.stderr ?? '') : '';
    fail(`zip failed${stderr ? `: ${stderr.trim()}` : ''}`);
  }

  if (!(await exists(zipPath))) {
    fail('zip reported success but the archive was not created');
  }
  const info = await stat(zipPath);
  console.log(`Packaged ${relative(ROOT, zipPath)} (${formatSize(info.size)})`);
}

main().catch((error) => {
  fail(error instanceof Error ? error.stack ?? error.message : String(error));
});
