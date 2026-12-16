import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/bridge';

let resolvedEnabled: boolean | null = null;
let initPromise: Promise<boolean> | null = null;

async function ensureEnabled(): Promise<boolean> {
  if (resolvedEnabled !== null) return resolvedEnabled;
  if (!isTauriRuntime) {
    resolvedEnabled = Boolean(import.meta.env.DEV);
    return resolvedEnabled;
  }
  if (!initPromise) {
    initPromise = invoke<boolean>('is_drag_debug_enabled')
      .then((enabled) => {
        resolvedEnabled = enabled;
        return enabled;
      })
      .catch(() => {
        resolvedEnabled = Boolean(import.meta.env.DEV);
        return resolvedEnabled;
      });
  }
  return initPromise;
}

export function initDragDebug(): void {
  void ensureEnabled();
}

export function logDragDebug(event: string, detail: Record<string, unknown>): void {
  if (resolvedEnabled === false) return;
  if (resolvedEnabled === null) {
    void ensureEnabled().then((enabled) => {
      if (enabled) logDragDebug(event, detail);
    });
    return;
  }
  if (isTauriRuntime) {
    void invoke('debug_log_drag', { event, detail }).catch(() => {
      // Ignore debug logging failures to avoid disrupting interaction.
    });
  } else if (import.meta.env.DEV) {
    console.debug(`[drag-debug] ${event}`, detail);
  }
}
