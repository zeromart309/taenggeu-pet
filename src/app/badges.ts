// Enamel pins on a 64-unit grid. The light comes from the upper left.
// Each standalone SVG only includes the gradients used by its artwork.
const cocoa = '#59332d';
const enamel = {
  ivory: ['#fff', '#fff5d9', '#e8b777'],
  honey: ['#fff7a7', '#ffce47', '#eb8326'],
  peach: ['#ffdab0', '#ff9c59', '#d95b2a'],
  berry: ['#ffad99', '#ff6558', '#c73842'],
  rose: ['#ffd4dd', '#ff87ac', '#dc4274'],
  mint: ['#cdffea', '#67d6bd', '#258c87'],
  leaf: ['#e5ffae', '#98d968', '#4a9e61'],
  sky: ['#d4f5ff', '#83cafa', '#4384d2'],
  ink: ['#8898d1', '#4e5e9d', '#303367'],
  lilac: ['#f3e1ff', '#c3a1fc', '#8c64ce'],
  stone: ['#fff9ea', '#e5dacc', '#bcab9d'],
};
type Glaze = keyof typeof enamel;

function piece(d: string, color: Glaze) {
  return `<path d="${d}" fill="url(#${color})"/>`;
}

// The outer edge follows the silhouette, including loops and folded corners.
function pin(d: string, color: Glaze) {
  return `<path d="${d}" transform="translate(0 2)" stroke="#cf9957" stroke-width="6" fill="#cf9957"/>
    <path d="${d}" stroke="#fffae4" stroke-width="6" fill="#fffae4"/>${piece(d, color)}`;
}

function gloss(d: string) {
  return `<path d="${d}" stroke="#fff" opacity=".83" stroke-width="2.7"/>`;
}

function star(x: number, y: number) {
  return `<path transform="translate(${x} ${y})" d="M0-7Q1-1 6 0Q1 1 0 7Q-1 1-6 0Q-1-1 0-7Z" fill="url(#honey)" stroke-width="1.9"/>`;
}

function smile(x: number, y: number, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <path stroke="#ffad97" stroke-width="4" d="M-13 4h2m22 0h2"/>
    <path stroke-width="4.4" d="M-8-1v1m16-1v1"/>
    <path stroke-width="2.5" d="M-4 3q2 4 4 1q2 3 4-1"/>
  </g>`;
}

const designs: Record<string, string> = {
  'first-day': `
    ${pin('M32 10C18 10 10 28 10 40C10 62 54 62 54 40C54 28 46 10 32 10Z', 'ivory')}
    ${smile(32, 28)}
    ${piece('M10 38L19 43L25 38L32 44L40 37L46 42L54 37C58 64 6 64 10 38Z', 'honey')}
    ${gloss('M17 46q2 4 8 5')}${star(13, 15)}${star(51, 12)}`,
  'together-hour': `
    ${pin('M10 24C2 14 17 3 24 10L27 14H37L40 10C47 3 62 14 54 24L51 27Q56 40 47 48L50 54L45 56L40 52Q32 55 24 52L19 56L14 54L17 48Q8 39 13 27Z', 'peach')}
    ${piece('M11 33a21 21 0 1 0 42 0a21 21 0 1 0-42 0', 'mint')}
    <circle cx="32" cy="33" r="15.7" fill="url(#ivory)" stroke-width="1.8"/>
    <path d="M32 22v11l5-8" stroke-width="3.8"/>
    <circle cx="32" cy="33" r="3.5" fill="url(#berry)" stroke-width="1.6"/>
    ${gloss('M12 17q1-4 6-5M44 12l3 1')}`,
  'together-ten-hours': `
    ${pin('M16 7H48Q55 7 52 15L48 17Q47 26 38 31Q47 37 48 46L52 49Q55 56 48 56H16Q9 56 12 49L16 46Q17 37 26 31Q17 26 16 17L12 15Q9 7 16 7Z', 'honey')}
    ${piece('M16 16H48Q47 26 38 31Q47 37 48 47H16Q17 37 26 31Q17 26 16 16Z', 'ink')}
    <path fill="url(#honey)" stroke="none" d="M23 23h18L32 31ZM32 34L44 46H20Z"/>
    ${gloss('M17 11h15M17 51h6')}${star(49, 30)}`,
  'keyboard-1000': `
    <g transform="rotate(-9 32 34)">
      ${pin('M14 21Q15 14 23 14H41Q49 14 50 21L56 44Q58 53 47 53H17Q6 53 8 44Z', 'lilac')}
      ${piece('M14 21Q15 14 23 14H41Q49 14 50 21L52 32Q53 41 44 41H20Q11 41 12 32Z', 'ivory')}
      <path stroke-width="4" d="M21 24l4-3v13m8-13v13m10-13-10 8m5-4 6 9"/>
      <path d="M13 48l4-7m34 7-4-7" opacity=".55" stroke-width="2"/>
      ${gloss('M23 46h10')}
    </g>${star(49, 10)}`,
  'mouse-500': `
    <g transform="rotate(20 32 32)">
      ${pin('M32 9C18 9 13 21 13 35C13 64 51 64 51 35C51 21 46 9 32 9Z', 'sky')}
      ${piece('M13 33Q14 9 32 9T51 33Q32 28 13 33Z', 'ivory')}
      <path d="M32 10V30"/><rect x="28.5" y="15" width="7" height="12" rx="3.5" fill="url(#honey)" stroke-width="2"/>
      ${smile(32, 40, .76)}${gloss('M19 24q1-5 4-7')}
    </g>
    <path d="M12 9l5 6M25 6v5M6 21l6 1" stroke="#e98b2f" stroke-width="3.6"/>`,
  'active-seven-days': `
    ${pin('M9 21Q9 14 16 14H48Q55 14 55 21V47Q55 55 47 55H17Q9 55 9 47Z', 'mint')}
    ${piece('M9 21Q9 14 16 14H48Q55 14 55 21V37L42 50H17Q9 50 9 42Z', 'ivory')}
    ${piece('M9 25V21Q9 14 16 14H48Q55 14 55 21V25Z', 'berry')}
    ${piece('M42 50V43Q42 37 48 37H55Z', 'honey')}
    <path stroke-width="7" d="M21 10v8M43 10v8"/>
    <path stroke="#ffdf85" stroke-width="3" d="M21 10v8M43 10v8"/>
    <path stroke-width="4.6" d="M23 32H36L29 44"/>`,
  'focus-first': `
    ${pin('M32 17C10 7 2 35 14 49C23 59 41 59 50 49C62 35 54 7 32 17Z', 'berry')}
    ${piece('M32 16Q25 6 16 10L22 17L16 21Q25 24 32 19Q40 24 48 20L41 16L47 9Q39 7 32 16Z', 'leaf')}
    <path d="M10 36Q32 39 54 36" stroke-width="1.9"/>
    <circle cx="32" cy="38" r="13" fill="url(#ivory)"/>
    <path d="M25 38l5 5 9-11" stroke-width="3.8" stroke="#307e60"/>
    ${gloss('M15 29l2-3')}`,
  'focus-ten': `
    ${pin('M15 20H9C3 20 8 39 21 38L29 44V48H23Q18 48 18 55H46Q46 48 41 48H35V44L43 38C56 39 61 20 55 20H49L47 15H17Z', 'honey')}
    <path d="M16 25H12Q13 31 19 33M48 25H52Q51 31 45 33" stroke-width="2"/>
    ${piece('M15 17H49Q50 44 32 44T15 17Z', 'berry')}
    ${piece('M15 17L23 12L20 7Q27 6 32 12Q38 6 44 7L41 12L49 17L37 16L32 21L27 16Z', 'leaf')}
    <path stroke="#fff5d6" stroke-width="3.6" d="M23 28l4-3v11m6-7c0-6 8-6 8 0v3c0 6-8 6-8 0Z"/>
    ${gloss('M23 52h7')}`,
  'album-letter-to-myself': `
    <g transform="rotate(-6 32 32)">
      ${pin('M9 25L27 10Q32 6 37 10L55 25V47Q55 53 49 53H15Q9 53 9 47Z', 'ink')}
      ${piece('M16 37V17Q16 13 20 13H44Q48 13 48 17V37Z', 'ivory')}
      <path d="M24 30V21L39 18V27" stroke-width="3"/>
      <path d="M21 30h1M36 27h1" stroke-width="6"/>
      ${piece('M9 25L32 40L55 25V47Q55 53 49 53H15Q9 53 9 47Z', 'sky')}
      <path d="M11 50L25 36M53 50L39 36" stroke-width="1.8"/>
      ${piece('M32 47C15 37 28 30 32 36C36 30 49 37 32 47Z', 'berry')}
    </g>`,
  'album-weekend': `
    ${pin('M8 35L13 33L19 21Q22 16 28 16H39Q45 16 48 23L52 32Q58 33 58 40V44Q58 49 52 49H12Q6 49 6 43V39Z', 'rose')}
    ${piece('M14 33L20 22Q22 18 28 18H39Q44 18 46 24L50 33Z', 'sky')}
    ${piece('M22 33C21 0 45 0 44 33Z', 'ivory')}
    <path d="M22 21h22" stroke-width="2"/>
    <path fill="url(#ink)" d="M22 21h9q0 10-9 5ZM35 21h9q0 10-9 5Z"/>
    <path d="M16 33h34"/>${gloss('M14 38h12M49 39h4')}
    <g fill="url(#ink)"><circle cx="19" cy="49" r="7"/><circle cx="46" cy="49" r="7"/></g>
    <path stroke="#fff3c2" stroke-width="4.5" d="M19 49h.1M46 49h.1"/>${star(12, 14)}`,
  'album-unspecial': `
    <g transform="rotate(-9 32 32)">
      ${pin('M32 56C23 51 7 37 7 24C7 10 23 6 32 17C41 6 57 10 57 24C57 37 41 51 32 56Z', 'rose')}
      ${piece('M7 26C5 11 22 5 32 17V32H9Z', 'mint')}
      ${piece('M32 32H55Q51 43 32 56Z', 'honey')}
      <path stroke="#fff8d9" stroke-width="2.3" stroke-dasharray="3 4" d="M32 49Q12 33 13 23Q16 11 32 24Q49 10 51 24Q51 34 32 49Z"/>
      <circle cx="32" cy="32" r="8" fill="url(#ivory)"/>
      <path d="M29 30l6 4m0-4-6 4" stroke-width="2.4"/>
    </g>`,
  'workshop-first-save': `
    ${pin('M10 16Q10 9 17 9H43L54 20V48Q54 55 47 55H17Q10 55 10 48Z', 'mint')}
    ${piece('M20 9H42V20Q42 24 38 24H24Q20 24 20 20Z', 'ink')}
    <path d="M35 14v5" stroke="#fff4cd" stroke-width="4.5"/>
    ${piece('M17 55V36Q17 30 23 30H41Q47 30 47 36V55Z', 'ivory')}
    ${smile(32, 41, .83)}${gloss('M14 16v6')}`,
  'workshop-first-export': `
    ${pin('M9 28L32 19L55 28V46Q55 49 51 50L32 57L13 50Q9 49 9 46Z', 'peach')}
    ${piece('M9 28L32 19L55 28L32 37Z', 'ivory')}
    ${piece('M32 37L55 28V46Q55 49 51 50L32 57Z', 'honey')}
    ${piece('M27 26V18H20Q17 18 19 15L30 6Q32 4 34 6L45 15Q47 18 44 18H37V26Q32 30 27 26Z', 'mint')}
    <path d="M16 38l8 3" stroke="#fff2c8" stroke-width="4"/>
    ${gloss('M39 39l9-4')}`,
  'pet-bond-50': `
    ${pin('M26 10C13 10 7 27 7 37C7 52 23 57 36 51L44 56Q58 45 58 35Q57 26 45 29Q39 10 26 10Z', 'ivory')}
    <path d="M14 31q3-6 6 0m9 0q3-6 6 0" stroke-width="3.3"/>
    <path d="M12 36h3m18 0h2" stroke="#ff9a91" stroke-width="4"/>
    <path d="M21 35q2 4 4 1q2 3 4-1"/>
    ${piece('M44 56C15 38 36 22 44 33C54 22 71 37 44 56Z', 'rose')}
    ${gloss('M34 38q0-3 3-3')}
    ${piece('M47 22C28 11 43 3 47 10C53 3 64 13 47 22Z', 'berry')}`,
};

const shell = pin('M32 8C19 8 11 26 11 39C11 62 53 62 53 39C53 26 45 8 32 8Z', 'stone');
const mystery = `<path d="M25 27c0-10 15-10 15-1 0 6-8 6-8 11m0 7v.2" stroke-width="5"/>`;
const lock = `<path d="M25 32v-5a7 7 0 0 1 14 0v5" stroke-width="3.5"/>
  <rect x="21" y="31" width="22" height="15" rx="5" fill="url(#ivory)"/>
  <path d="M32 37v3" stroke-width="3.5"/>`;

function renderPin(art: string, stroke: string) {
  const gradients = Object.entries(enamel)
    .filter(([id]) => art.includes(`url(#${id})`))
    .map(([id, [light, base, shade]]) => `<linearGradient id="${id}" x2="28%" y2="100%">
      <stop stop-color="${light}"/><stop offset=".64" stop-color="${base}"/><stop offset="1" stop-color="${shade}"/>
    </linearGradient>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" stroke="${stroke}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" fill="none"><defs>${gradients}</defs>${art}</svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

export const badgeIds = Object.keys(designs);
const earnedPins = new Map(badgeIds.map(id => [id, renderPin(designs[id], cocoa)]));
const lockedPin = renderPin(shell + lock, '#907865');
const secretPin = renderPin(shell + mystery, '#907865');

export function badgeView(id: string, earned: boolean) {
  const secret = !earned && id.startsWith('album-');
  const src = earned ? earnedPins.get(id) ?? lockedPin : secret ? secretPin : lockedPin;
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
