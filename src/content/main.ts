/**
 * Typegait content script entry point.
 *
 * Bundled by scripts/build.mjs as an IIFE (dist/content.js) and injected
 * programmatically with chrome.scripting.executeScript. Re-injection is a
 * no-op thanks to the globalThis guard inside bootstrapContentScript().
 */
import { bootstrapContentScript } from './bootstrap';

export { CONTENT_GLOBAL_FLAG, bootstrapContentScript } from './bootstrap';
export { ContentController } from './controller';

bootstrapContentScript();
