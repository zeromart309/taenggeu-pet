import { previewRewards } from '../platform/rewardPreview';
const key = 'taenggeu.recentSkins';
let history: string[] = [];

// Both the pet menu and Settings can change the body while the other window is closed.
export function rememberSkin(id: string): string[] {
  if (previewRewards) return [id];
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(stored)) history = stored.filter(item => typeof item === 'string').slice(0, 8);
  } catch { /* Fall back to this window's history. */ }
  if (history[0] !== id) {
    history = [id, ...history.filter(item => item !== id)].slice(0, 8);
    try { localStorage.setItem(key, JSON.stringify(history)); } catch { /* Storage unavailable. */ }
  }
  return history;
}
