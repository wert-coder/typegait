import { ContentController } from './controller';

/** Global flag used to keep content-script initialization idempotent. */
export const CONTENT_GLOBAL_FLAG = '__typegaitContentScriptInitialized';

interface ContentGlobalState {
  controller: ContentController;
}

type TypegaitGlobal = typeof globalThis & {
  [CONTENT_GLOBAL_FLAG]?: ContentGlobalState;
};

/**
 * Initialize the Typegait content script exactly once per page/isolated world.
 * Re-injection (programmatic executeScript) is a no-op: the existing listener
 * answers TG_PING and drives the active session.
 */
export function bootstrapContentScript(): ContentController | null {
  const g = globalThis as TypegaitGlobal;
  if (g[CONTENT_GLOBAL_FLAG]) return null;

  const controller = new ContentController();
  g[CONTENT_GLOBAL_FLAG] = { controller };

  const chromeApi = (globalThis as { chrome?: typeof chrome }).chrome;
  const onMessage = chromeApi?.runtime?.onMessage;
  if (onMessage && typeof onMessage.addListener === 'function') {
    onMessage.addListener(
      (message: unknown, _sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void): boolean => {
        // All responses are synchronous; never return true (no async channel).
        return controller.handleMessage(message, sendResponse);
      },
    );
  }
  return controller;
}
