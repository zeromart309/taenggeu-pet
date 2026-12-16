const crown = '<path fill="#ffc039" d="M18 29l-3-12 10 6 7-12 7 12 10-6-3 12Z"/><circle cx="32" cy="23" r="2" fill="#fff"/>';
const star = '<path fill="#ffbf27" d="M0-8Q1-1 7 0Q1 1 0 8Q-1 1-7 0Q-1-1 0-8Z"/>';
const designs: Record<string, string> = {
  'first-day': '<ellipse cx="32" cy="34" rx="14" ry="17" fill="#ffca40"/><path d="M25 29v3m14-3v3m-10 2q3 4 6 0"/><path fill="#fff" d="M13 35l9 6 5-5 7 6 7-7 4 5 6-5a19 19 0 0 1-38 0Z"/>',
  'together-hour': '<path stroke="#eda129" stroke-width="5" d="M32 15v40M12 35h40M19 21l26 28m0-28L19 49"/><circle cx="32" cy="35" r="15" fill="#fffbda"/><path d="M32 24v11l8 4" stroke-width="4"/>',
  'together-ten-hours': crown + '<path stroke-width="4" d="M17 38l3-3v12m6-9a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0Zm15-3v12m8-12v12m-8-6h8"/>',
  'keyboard-1000': '<rect x="14" y="20" width="36" height="31" rx="7" fill="#e9b979"/><rect x="16" y="17" width="32" height="26" rx="6" fill="#fffef5"/><path stroke-width="4" d="M28 24v12m9-12-9 7m3-2 7 7"/>',
  'mouse-500': '<path fill="#fff" d="M32 15C16 15 9 53 32 53S48 15 32 15Z"/><path d="M32 15v17m-14 1h28"/><rect x="29" y="21" width="6" height="10" rx="3" fill="#f8b634"/>',
  'active-seven-days': '<rect x="15" y="20" width="34" height="30" rx="5" fill="#fff"/><path fill="#ee8860" d="M15 29v-5q0-4 5-4h24q5 0 5 4v5Z"/><path stroke-width="4" d="M24 16v7m16-7v7M27 35h10l-6 10"/>',
  'focus-first': '<path stroke="#e99418" stroke-width="4" d="M45 22a18 18 0 1 1-13-5"/><g transform="translate(24 34)">'+star+'</g><g transform="translate(40 34)">'+star+'</g>',
  'focus-ten': '<path fill="#ff9929" d="M32 29C10 18 9 52 32 52S54 18 32 29Z"/><path stroke="#fff5ba" stroke-width="4" d="M20 39q0-5 4-5"/>'+crown,
  'album-letter-to-myself': '<rect x="13" y="24" width="38" height="24" rx="4" fill="#fffcf2"/><path d="M14 26l18 13 18-13"/><circle cx="32" cy="37" r="8" fill="#234362" stroke="#112f49"/><path fill="#ffdd81" stroke="none" d="M32 42l-4-5q-1-5 4-2 5-3 4 2Z"/>',
  'album-weekend': '<path stroke="#e45d79" stroke-width="4" fill="#783e30" d="M11 29l18 3q0 11-10 8-6-2-8-11Zm42 0-18 3q0 11 10 8 6-2 8-11ZM29 33q3-4 6 0"/><path stroke="#ffc3bc" d="M18 35l2-2m20 3 3-3"/>',
  'album-unspecial': '<g transform="rotate(-12 32 35)"><rect x="16" y="21" width="32" height="28" rx="5" fill="#7ea575"/><path fill="#db6251" d="M16 21h16v28h16V35H16Z"/><path stroke="#fff6ce" stroke-dasharray="2 4" d="M19 24h26v22H19ZM32 24v22M19 35h26"/></g>',
};

export const badgeIds = Object.keys(designs);

export function badgeView(id: string, earned: boolean) {
  const secret = !earned && id.startsWith('album-');
  const shell = 'M32 3C8 3-9 61 32 61S56 3 32 3Z';
  const art = earned ? designs[id] : secret
    ? '<text x="32" y="41" font-family="system-ui" font-size="18" font-weight="900" fill="#977b5d" stroke="none" text-anchor="middle">???</text>'
    : '<g opacity=".42" transform="translate(32 34)">'+star+'</g>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" stroke="${earned ? '#8c481c' : '#b29979'}" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round" fill="none">
    <linearGradient id="glaze" x2="0" y2="1"><stop stop-color="#fffef6"/><stop offset="1" stop-color="${earned ? '#ffbe3b' : '#ddcfba'}"/></linearGradient>
    <path d="${shell}" fill="url(#glaze)"/><path d="${shell}" transform="translate(4 4) scale(.875)" stroke="#fff9df"/>
    ${art}<path stroke="#fff" stroke-width="3" d="M22 16q3-5 9-6"/></svg>`;
  return { secret, label: secret ? '???' : 'achievement.' + id, src: 'data:image/svg+xml,' + encodeURIComponent(svg) };
}

export function badgeIcon(src: string) {
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  img.width = img.height = 46;
  img.style.flexShrink = '0';
  return img;
}
