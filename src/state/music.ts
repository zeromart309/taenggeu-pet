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
