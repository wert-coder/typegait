#!/usr/bin/env node
/**
 * Typegait build: bundles the three extension entry points with esbuild and
 * copies static assets into dist/.
 *
 *   src/sidepanel/main.tsx -> dist/sidepanel.js
 *   src/content/main.ts    -> dist/content.js
 *   src/background/main.ts -> dist/background.js
 *
 * Static files:
 *   public/manifest.json   -> dist/manifest.json
 *   public/icons/*         -> dist/icons/*
 *   src/sidepanel/index.html -> dist/sidepanel.html
 *   src/sidepanel/popup.html -> dist/popup.html
 *   src/sidepanel/styles.css -> dist/sidepanel.css (optional)
 *
 * No source maps are emitted or copied.
 */

import { build } from 'esbuild';
import {
  access,
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
} from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const ICONS_DIR = join(DIST, 'icons');

const MINIFY = process.argv.includes('--minify') || process.env.TYPEGAIT_MINIFY === '1';

/** @type {Array<{name: string, entry: string, outfile: string, jsx?: boolean}>} */
const BUNDLES = [
  {
    name: 'sidepanel',
    entry: 'src/sidepanel/main.tsx',
    outfile: 'dist/sidepanel.js',
    jsx: true,
  },
  {
    name: 'content',
    entry: 'src/content/main.ts',
    outfile: 'dist/content.js',
  },
  {
    name: 'background',
    entry: 'src/background/main.ts',
    outfile: 'dist/background.js',
  },
];

const REQUIRED_FILES = [
  'public/manifest.json',
  'src/sidepanel/index.html',
  ...BUNDLES.map((bundle) => bundle.entry),
];

const OPTIONAL_FILES = [{ src: 'src/sidepanel/styles.css', out: 'dist/sidepanel.css' }];

function fail(message) {
  console.error(`Build failed: ${message}`);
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

async function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function preflight() {
  const missing = [];
  for (const rel of REQUIRED_FILES) {
    if (!(await exists(join(ROOT, rel)))) missing.push(rel);
  }
  if (missing.length > 0) {
    fail(`missing required source file(s):\n  - ${missing.join('\n  - ')}`);
  }

  const manifestPath = join(ROOT, 'public/manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    fail(`public/manifest.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    fail('public/manifest.json must contain a JSON object');
  }
  if (manifest.manifest_version !== 3) {
    fail('public/manifest.json must declare manifest_version 3');
  }
  const version = manifest.version;
  if (typeof version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(version)) {
    fail('public/manifest.json is missing a valid version');
  }
  if (!manifest.background || manifest.background.service_worker !== 'background.js') {
    fail('public/manifest.json must declare background.service_worker "background.js"');
  }
  if (!manifest.side_panel || manifest.side_panel.default_path !== 'sidepanel.html') {
    fail('public/manifest.json must declare side_panel.default_path "sidepanel.html"');
  }
  if (!manifest.action || manifest.action.default_popup !== 'popup.html') {
    fail('public/manifest.json must declare action.default_popup "popup.html"');
  }

  // Icons referenced by the manifest must exist (run scripts/make-icons.mjs).
  const iconSet = new Set();
  for (const source of [manifest.icons, manifest.action?.default_icon]) {
    if (source && typeof source === 'object') {
      for (const rel of Object.values(source)) {
        if (typeof rel === 'string') iconSet.add(rel);
      }
    }
  }
  const missingIcons = [];
  for (const rel of iconSet) {
    if (!(await exists(join(ROOT, 'public', rel)))) missingIcons.push(`public/${rel}`);
  }
  if (missingIcons.length > 0) {
    fail(
      `missing icon file(s):\n  - ${missingIcons.join('\n  - ')}\n` +
        'Run "node scripts/make-icons.mjs" to generate them.',
    );
  }
}

async function cleanDist() {
  await rm(DIST, { recursive: true, force: true });
  await mkdir(ICONS_DIR, { recursive: true });
}

async function bundleAll() {
  for (const bundle of BUNDLES) {
    const outfile = join(ROOT, bundle.outfile);
    await mkdir(dirname(outfile), { recursive: true });

    /** @type {import('esbuild').BuildOptions} */
    const options = {
      entryPoints: [join(ROOT, bundle.entry)],
      outfile,
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: ['chrome116'],
      minify: MINIFY,
      sourcemap: false,
      legalComments: 'none',
      logLevel: 'warning',
      define: {
        'process.env.NODE_ENV': '"production"',
      },
    };
    if (bundle.jsx) {
      options.jsx = 'automatic';
      options.jsxImportSource = 'preact';
    }

    try {
      await build(options);
    } catch (error) {
      if (error && typeof error === 'object' && Array.isArray(error.errors) && error.errors.length > 0) {
        for (const detail of error.errors) {
          const loc = detail.location
            ? `${relative(ROOT, detail.location.file)}:${detail.location.line}:${detail.location.column}`
            : bundle.entry;
          console.error(`  ${loc}: ${detail.text}`);
        }
        fail(`esbuild failed for ${bundle.name} (${bundle.entry})`);
      }
      fail(`esbuild failed for ${bundle.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

async function copyStatic() {
  const copied = [];

  // Manifest (validated in preflight).
  await copyFile(join(ROOT, 'public/manifest.json'), join(DIST, 'manifest.json'));
  copied.push('dist/manifest.json');

  // Icons.
  const iconEntries = await readdir(join(ROOT, 'public/icons'), { withFileTypes: true });
  for (const entry of iconEntries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.')) continue; // skip .DS_Store etc.
    await copyFile(join(ROOT, 'public/icons', entry.name), join(ICONS_DIR, entry.name));
    copied.push(`dist/icons/${entry.name}`);
  }

  // Side panel + toolbar popup HTML + styles.
  await copyFile(join(ROOT, 'src/sidepanel/index.html'), join(DIST, 'sidepanel.html'));
  copied.push('dist/sidepanel.html');
  await copyFile(join(ROOT, 'src/sidepanel/popup.html'), join(DIST, 'popup.html'));
  copied.push('dist/popup.html');

  for (const file of OPTIONAL_FILES) {
    if (await exists(join(ROOT, file.src))) {
      await copyFile(join(ROOT, file.src), join(DIST, file.out.slice('dist/'.length)));
      copied.push(file.out);
    }
  }

  return copied;
}

async function printSummary(copied) {
  const outputs = [
    'dist/background.js',
    'dist/content.js',
    'dist/sidepanel.js',
    ...copied,
  ];
  console.log('Build complete:');
  for (const rel of outputs) {
    try {
      const info = await stat(join(ROOT, rel));
      console.log(`  ${rel.padEnd(28)} ${await formatSize(info.size)}`);
    } catch {
      console.log(`  ${rel.padEnd(28)} (missing?)`);
    }
  }
}

async function main() {
  await preflight();
  await cleanDist();
  await bundleAll();
  const copied = await copyStatic();
  await printSummary(copied);
}

main().catch((error) => {
  fail(error instanceof Error ? error.stack ?? error.message : String(error));
});
