import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  type BrowserContext,
  type Page,
  type TestInfo,
  type Worker,
} from '@playwright/test';

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(E2E_DIR, '..', '..');
const FIXTURES_DIR = path.resolve(E2E_DIR, '..', 'fixtures');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
};

let fixtureServer: http.Server | undefined;
let fixtureBaseUrl: string | undefined;

/**
 * Starts (once per worker) a tiny static HTTP server on 127.0.0.1 serving
 * `tests/fixtures/` and returns its base URL. Uses port 0 so parallel workers
 * or repeated runs never collide.
 */
export async function startFixtureServer(): Promise<string> {
  if (fixtureServer && fixtureBaseUrl) return fixtureBaseUrl;

  const root = path.resolve(FIXTURES_DIR);
  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        let pathname = decodeURIComponent(requestUrl.pathname);
        if (pathname === '/' || pathname === '') pathname = '/index.html';
        const filePath = path.resolve(root, `.${pathname}`);
        if (filePath !== root && !filePath.startsWith(root + path.sep)) {
          res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        const body = await readFile(filePath);
        res.writeHead(200, {
          'content-type': MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        });
        res.end(body);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  server.unref();

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Fixture server did not report a TCP port');
  }
  fixtureServer = server;
  fixtureBaseUrl = `http://127.0.0.1:${address.port}`;
  return fixtureBaseUrl;
}

/** Stops the fixture server started by `startFixtureServer`. */
export async function stopFixtureServer(): Promise<void> {
  const server = fixtureServer;
  fixtureServer = undefined;
  fixtureBaseUrl = undefined;
  if (!server) return;
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

/** Absolute path to the built unpacked extension (`dist/`). */
export function getDistDir(): string {
  const distDir = path.resolve(REPO_ROOT, 'dist');
  const manifestPath = path.join(distDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(
      `Built extension not found at ${manifestPath}. Run "npm run build" first ` +
        '("npm run test:e2e" builds automatically).',
    );
  }
  return distDir;
}

/** Chrome extension id alphabet: each hex nibble 0..f maps to a..p. */
function extensionIdFromDigest(digest: Uint8Array): string {
  let id = '';
  for (let i = 0; i < 16; i += 1) {
    const byte = digest[i] ?? 0;
    id += String.fromCharCode(97 + (byte >> 4));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return id;
}

/**
 * Fallback id derivation matching Chrome's unpacked-extension id rules:
 * sha256 of the manifest "key" when present, otherwise sha256 of the
 * absolute extension path. Only used when the service worker URL is not
 * observable in time.
 */
function deriveExtensionId(distDir: string): string {
  try {
    const manifest = JSON.parse(readFileSync(path.join(distDir, 'manifest.json'), 'utf8')) as {
      key?: unknown;
    };
    if (typeof manifest.key === 'string' && manifest.key.length > 0) {
      const digest = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest();
      return extensionIdFromDigest(digest);
    }
  } catch {
    // Fall through to the path-derived id.
  }
  // Chrome canonicalizes (realpaths) the extension path before hashing it.
  let canonical = path.resolve(distDir);
  try {
    canonical = realpathSync(distDir);
  } catch {
    // Keep the resolved path if realpath is unavailable.
  }
  const digest = createHash('sha256').update(canonical).digest();
  return extensionIdFromDigest(digest);
}

function extensionIdFromWorkerUrl(url: string): string | undefined {
  const match = /^chrome-extension:\/\/([a-p]{32})\//.exec(url);
  return match?.[1];
}

/** Waits for the extension's background service worker and returns it (or null). */
export async function findExtensionWorker(
  context: BrowserContext,
  extensionId: string,
  timeoutMs = 10_000,
): Promise<Worker | null> {
  const prefix = `chrome-extension://${extensionId}/`;
  const existing = context.serviceWorkers().find((worker) => worker.url().startsWith(prefix));
  if (existing) return existing;
  try {
    return await context.waitForEvent('serviceworker', {
      predicate: (worker) => worker.url().startsWith(prefix),
      timeout: timeoutMs,
    });
  } catch {
    return null;
  }
}

async function resolveExtensionId(context: BrowserContext, distDir: string): Promise<string> {
  for (const worker of context.serviceWorkers()) {
    const id = extensionIdFromWorkerUrl(worker.url());
    if (id) return id;
  }
  try {
    const worker = await context.waitForEvent('serviceworker', {
      predicate: (candidate) => extensionIdFromWorkerUrl(candidate.url()) !== undefined,
      timeout: 8_000,
    });
    const id = extensionIdFromWorkerUrl(worker.url());
    if (id) return id;
  } catch {
    // Service worker did not register in time; try the deterministic id so
    // the test can still report a meaningful failure inside the extension page.
  }
  return deriveExtensionId(distDir);
}

export interface Harness {
  context: BrowserContext;
  extensionId: string;
  /** Fixture page (http://127.0.0.1:<port>/index.html). */
  fixture: Page;
  /** Extension side panel opened as a regular browser tab. */
  sidepanel: Page;
  baseUrl: string;
  fixtureUrl: string;
  /** Closes the context, saves failure artifacts when testInfo failed, and removes the profile dir. */
  close(): Promise<void>;
}

export interface HarnessOptions {
  /** File under tests/fixtures/ to load in the fixture tab (default: index.html). */
  fixturePath?: string;
  /** Pass the test's `testInfo` to capture trace/screenshots on failure. */
  testInfo?: TestInfo;
}

/**
 * Launches Chromium with the built extension loaded, opens the fixture page,
 * then opens sidepanel.html in a second tab. Opening order matters: the side
 * panel tab is active at Start time, so the UI's target-tab resolver falls
 * back to the most recently used http/https tab (the fixture page).
 *
 * Set HEADED=1 to watch the run in a visible browser window.
 */
export async function launchHarness(options: HarnessOptions = {}): Promise<Harness> {
  const baseUrl = await startFixtureServer();
  const distDir = getDistDir();
  const fixturePath = options.fixturePath ?? 'index.html';
  const testInfo = options.testInfo;
  const headed = process.env.HEADED === '1';
  const userDataDir = await mkdtemp(path.join(tmpdir(), 'typegait-e2e-'));

  // Optional escape hatch for local debugging with an already-installed
  // Chromium build; normal runs use Playwright's bundled `chromium` channel.
  const executablePath = process.env.CHROMIUM_EXECUTABLE;
  let context: BrowserContext | null = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
      headless: !headed,
      args: [
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });

    const extensionId = await resolveExtensionId(context, distDir);
    const fixtureUrl = `${baseUrl}/${fixturePath}`;

    // 1) Fixture page first so it is the most recent http/https tab.
    const fixture = await context.newPage();
    await fixture.goto(fixtureUrl, { waitUntil: 'load' });
    await fixture.locator('#target-input').waitFor({ state: 'visible', timeout: 15_000 });

    // 2) Side panel last so it starts as the active tab.
    const sidepanel = await context.newPage();
    await sidepanel.goto(`chrome-extension://${extensionId}/sidepanel.html`, {
      waitUntil: 'domcontentloaded',
    });
    await sidepanel
      .locator('[data-testid="text-input"]')
      .waitFor({ state: 'visible', timeout: 15_000 });

    const launchedContext = context;
    let closed = false;
    return {
      context: launchedContext,
      extensionId,
      fixture,
      sidepanel,
      baseUrl,
      fixtureUrl,
      async close() {
        if (closed) return;
        closed = true;
        if (testInfo) {
          try {
            const failed = testInfo.status !== testInfo.expectedStatus;
            if (failed) {
              await mkdir(testInfo.outputDir, { recursive: true }).catch(() => {});
              // The test runner records the trace for persistent contexts via
              // `use.trace`; screenshots for manually opened pages are saved here.
              await fixture
                .screenshot({ path: testInfo.outputPath('fixture-failure.png'), timeout: 3000 })
                .catch(() => {});
              await sidepanel
                .screenshot({ path: testInfo.outputPath('sidepanel-failure.png'), timeout: 3000 })
                .catch(() => {});
            }
          } catch {
            // Never let artifact collection mask the real test result.
          }
        }
        await launchedContext.close().catch(() => {});
        await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(
          () => {},
        );
      },
    };
  } catch (error) {
    if (context) await context.close().catch(() => {});
    await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(
      () => {},
    );
    throw error;
  }
}
