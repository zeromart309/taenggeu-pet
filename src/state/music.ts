export interface Track {
  playing: boolean;
  title: string;
  artist: string;
  app: string;
  isTaeyeon: boolean;
}

export function parseTrack(value: unknown): Track | null {
  if (!value || typeof value !== 'object') return null;
  const { playing, title, artist, app, isTaeyeon } = value as Track;
  if (playing !== true || typeof isTaeyeon !== 'boolean'
    || ![title, artist, app].every(s => typeof s === 'string' && s.length <= 320)) return null;
  return { playing, title, artist, app, isTaeyeon };
}

export const pauseHoldMs = 5000;

export function keepPausedSticker(pausedAt: number, now: number, hovered: boolean): boolean {
  return hovered || now - pausedAt < pauseHoldMs;
}

export function playerName(app: string): string {
  switch (app) {
    case 'com.spotify.client': return 'Spotify';
    case 'com.apple.Music': return 'Apple Music';
    case 'com.netease.163music': return '网易云音乐';
    case 'com.tencent.QQMusicMac': return 'QQ Music';
    default: return app;
  }
}
