// Keep this order aligned with the native achievement catalog and the 4 × 4 artwork.
export const badgeIds = [
  'first-day',
  'together-hour',
  'together-ten-hours',
  'keyboard-1000',
  'mouse-500',
  'active-seven-days',
  'focus-first',
  'focus-ten',
  'album-letter-to-myself',
  'album-weekend',
  'album-unspecial',
  'workshop-first-save',
  'workshop-first-export',
  'pet-bond-50',
];

function badgeUrl(name: string) {
  return new URL(`./badges/${name}.webp`, import.meta.url).href;
}

const earnedPins = new Map(badgeIds.map((id) => [id, badgeUrl(id)]));
const lockedPin = badgeUrl('locked');
const secretPin = badgeUrl('mystery');

export function badgeView(id: string, earned: boolean) {
  const secret = !earned && id.startsWith('album-');
  const src = earned ? (earnedPins.get(id) ?? lockedPin) : secret ? secretPin : lockedPin;
  return { secret, label: secret ? '???' : 'achievement.' + id, src };
}

export function badgeIcon(src: string) {
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  img.width = img.height = 46;
  img.style.flexShrink = '0';
  return img;
}

export const specialBadge = (id: string) => id.startsWith('album-') || id === 'active-seven-days';
export const effectKeys = ['albumMotion', 'albumNotice', 'albumSound'] as const;
export function effectOn(key: (typeof effectKeys)[number]) {
  return localStorage.getItem('taenggeu.' + key) !== 'off';
}
