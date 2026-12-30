import { invoke } from '@tauri-apps/api/core';
import type { AppSettings } from '../state/types';
import type { RewardState } from '../workshop/catalog';

// A unique Vite launch ID scopes the try-on to this development session.
// Never send the simulated collection or appearance to native storage or sync.
const session = import.meta.env.VITE_REWARD_PREVIEW;
export const previewRewards = import.meta.env.DEV && !!session && '__TAURI_INTERNALS__' in window;
const key = 'taenggeu.dev.tryOn';
type Outfit = Pick<AppSettings, 'activePreset' | 'slots' | 'bodyVariant' | 'mouseTheme'>;

export async function readRewards(): Promise<RewardState> {
  if (previewRewards) {
    const { allRewards } = await import('../app/rewardDemo');
    return allRewards();
  }
  return invoke<RewardState>('reward_state');
}

export function previewOutfit(settings: AppSettings): AppSettings {
  if (!previewRewards) return settings;
  try {
    const cached = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (cached?.session === session) return { ...settings, ...cached.outfit };
  } catch { /* An unavailable preview cache must not stop the pet. */ }
  return settings;
}

export function tryOn({ activePreset, slots, bodyVariant, mouseTheme }: Outfit) {
  const outfit = { activePreset, slots, bodyVariant, mouseTheme };
  localStorage.setItem(key, JSON.stringify({ session, outfit }));
}

export function watchTryOn(refresh: () => void) {
  const onChange = (event: StorageEvent) => {
    if (event.key === key) refresh();
  };
  window.addEventListener('storage', onChange);
  return () => window.removeEventListener('storage', onChange);
}
