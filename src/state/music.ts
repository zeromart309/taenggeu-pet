export interface Track {
  playing: boolean;
  title: string;
  artist: string;
  album: string;
  isTaeyeon: boolean;
}

export function parseTrack(value: unknown): Track | null {
  if (!value || typeof value !== 'object') return null;
  const { playing, title, artist, album = '', isTaeyeon } = value as Track;
  if (playing !== true || typeof isTaeyeon !== 'boolean'
    || ![title, artist, album].every(s => typeof s === 'string' && s.length <= 320)) return null;
  return { playing, title, artist, album, isTaeyeon };
}

export const pauseHoldMs = 5000;

export function keepPausedSticker(pausedAt: number, now: number, hovered: boolean): boolean {
  return hovered || now - pausedAt < pauseHoldMs;
}

export function trackSubtitle({ title, artist, album }: Track): string {
  return [title && artist, album.trim()].filter(Boolean).join(' · ');
}
