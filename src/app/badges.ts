const cream = '#fff9e9';
const cocoa = '#603a32';

// A wide cream under-stroke follows the cut edge of each sticker.
function sticker(d: string, fill: string) {
  return `<path d="${d}" stroke="${cream}" stroke-width="7"/><path d="${d}" fill="${fill}"/>`;
}

function shine(x: number, y: number) {
  return `<path transform="translate(${x} ${y})" fill="#ffcf55" stroke-width="2" d="M0-7Q1-1 6 0Q1 1 0 7Q-1 1-6 0Q-1-1 0-7Z"/>`;
}

const face = `
  <path stroke="#ffb5a7" stroke-width="5" d="M19 34h2m22 0h2"/>
  <path stroke-width="4" d="M24 28v1m16-1v1"/>
  <path stroke-width="2.4" d="M28 31q2 4 4 1q2 3 4-1"/>
  <circle cx="36" cy="36" r="1.3" fill="${cocoa}" stroke="none"/>`;

const designs: Record<string, string> = {
  'first-day': `
    ${sticker('M32 10C11 10-2 57 32 57S53 10 32 10Z', cream)}
    <path d="M12 39l9 4 6-4 7 5 7-5 5 4 6-4C51 63 13 63 12 39Z" fill="#ffcb54"/>
    <path d="M21 48q3 3 8 3" stroke="#fff4ba"/>
    ${face}${shine(11,15)}`,
  'together-hour': `
    <g transform="rotate(10 32 32)">
      ${sticker('M11 24C0 20 13 3 23 10Q26 12 23 16M41 16Q38 12 41 10C51 3 64 20 53 24', '#ff9885')}
      <path d="M20 48l-5 6m29-6 5 6" stroke-width="5"/>
      <path d="M32 12C2 12 2 56 32 56S62 12 32 12Z" fill="#67c9be"/>
      <circle cx="32" cy="34" r="16" fill="${cream}" stroke="none"/>
      <path d="M32 23v11l9 3" stroke-width="4"/>
      <circle cx="32" cy="34" r="3" fill="#ff907b" stroke="none"/>
    </g>`,
  'together-ten-hours': `
    ${sticker('M12 31L7 15Q6 10 11 12L23 19L29 8Q32 3 35 8L42 19L53 12Q58 10 57 15L52 31Q58 57 32 57T12 31Z', '#ffbd42')}
    <path fill="#ffe68a" stroke="none" d="M13 17l10 6 9-13 8 13 11-6-4 9Q32 22 17 26Z"/>
    <path fill="#a95b55" d="M12 31Q32 25 52 31Q58 57 32 57T12 31Z"/>
    <path stroke="#fff5cc" stroke-width="4.5" d="M21 39l5-4v14m9-9c0-7 10-7 10 0v4c0 7-10 7-10 0Z"/>
    <path fill="#f47879" stroke-width="2" d="M32 16l4 5-4 5-4-5Z"/>`,
  'keyboard-1000': `
    <g transform="rotate(-10 32 34)">
      ${sticker('M12 23Q13 16 21 16H43Q51 16 52 23L56 45Q57 54 46 54H18Q7 54 8 45Z', '#a48bd6')}
      <rect x="13" y="15" width="38" height="30" rx="9" fill="#e2d5ff"/>
      <path d="M19 25q0-4 5-4" stroke="white"/>
      <path stroke-width="5" d="M27 23v14m11-14-10 8m4-3 7 9"/>
    </g>${shine(51,12)}`,
  'mouse-500': `
    <g transform="rotate(19 32 34)">
      ${sticker('M32 11C11 11 4 57 32 57S53 11 32 11Z', '#91c9f5')}
      <path fill="#daefff" d="M14 34Q16 11 32 11T50 34Q32 30 14 34Z"/>
      <path d="M32 12V32"/>
      <rect x="28" y="18" width="8" height="12" rx="4" fill="#ffcb61" stroke-width="2.5"/>
      <path stroke="white" d="M21 40q0 5 5 8"/>
    </g>
    <path stroke="#ed8c33" stroke-width="4" d="M12 13l5 5M24 7l1 6M7 25h6"/>`,
  'active-seven-days': `
    <g transform="rotate(6 32 32)">
      ${sticker('M9 23Q9 14 18 14H46Q55 14 55 23V46Q55 55 46 55H18Q9 55 9 46Z', '#ffd6a6')}
      <path fill="${cream}" d="M9 26H55V37Q55 50 40 50H17Q9 50 9 42Z"/>
      <path fill="#ff8876" d="M9 27V22Q9 14 18 14H46Q55 14 55 22V27Z"/>
      <path stroke-width="5" d="M21 9v10M43 9v10M26 34h12l-7 11"/>
      <path fill="#ffcc66" stroke-width="2" d="M43 50q4-4 2-10 6 2 10-3-1 10-12 13Z"/>
    </g>`,
  'focus-first': `
    ${sticker('M32 11C2 11 2 56 32 56S62 11 32 11Z', '#b7e2b0')}
    <path stroke="#fffce3" stroke-width="6" d="M44 25A15 15 0 1 0 47 38"/>
    <path stroke-width="5" d="M23 34l6 6 11-13"/>
    ${shine(49,14)}`,
  'focus-ten': `
    ${sticker('M32 20C2 9 1 57 32 57S62 9 32 20Z', '#ff8169')}
    <path d="M17 39Q31 56 51 37Q46 54 30 53Q21 52 17 39" fill="#e55850" stroke="none"/>
    <path d="M15 34q0-6 5-7" stroke="#ffe5c6" stroke-width="4"/>
    <path fill="#ffcf4b" d="M22 21l-4-11 9 5 5-9 5 9 9-5-4 11Z"/>
    <path fill="#91c878" stroke-width="2.5" d="M32 19Q19 16 16 23l10 1-1 7 8-5 9 4-3-7 10-1Q42 15 32 19Z"/>
    <path stroke="#fff6d9" stroke-width="4" d="M26 38l5 5 9-10"/>`,
  'album-letter-to-myself': `
    <g transform="rotate(-8 32 32)">
      ${sticker('M8 25L27 10Q32 6 37 10L56 25V47Q56 53 49 53H15Q8 53 8 47Z', '#8facd2')}
      <rect x="15" y="17" width="34" height="28" rx="4" fill="${cream}"/>
      <path stroke="#c59777" d="M23 24h16"/>
      <path fill="#d6e8ff" d="M8 25l24 14 24-14v22q0 6-7 6H15q-7 0-7-6Z"/>
      <path d="M10 50l15-13m29 13L39 37" stroke-width="2"/>
      <circle cx="32" cy="38" r="10" fill="#365380" stroke-width="2"/>
      <path fill="#ffd779" stroke="none" d="M32 44C18 33 31 31 32 35C34 31 46 33 32 44Z"/>
    </g>`,
  'album-weekend': `
    ${sticker('M32 9C11 9-3 55 32 55S53 9 32 9Z', '#ffdf8a')}
    <g transform="rotate(-6 32 32)">
      <path fill="#ff8bae" d="M30 29q2-2 4 0Q46 24 58 26Q58 45 44 45Q36 45 34 35Q32 33 30 35Q28 45 20 45Q6 45 6 26Q18 24 30 29Z"/>
      <path fill="#643e56" stroke="none" d="M11 30q9-1 15 2-1 9-7 9-6 0-8-11m42 0q-9-1-15 2 1 9 7 9 6 0 8-11"/>
      <path stroke="#ffdfed" d="M16 35l3-3m23 4 3-3"/>
      <path stroke-width="2.4" d="M29 46q3 4 6 0"/>
    </g>${shine(49,14)}`,
  'album-unspecial': `
    <g transform="rotate(-12 32 32)">
      ${sticker('M11 18Q10 10 19 11L45 10Q54 9 53 19L54 46Q54 55 44 53L19 54Q10 55 11 45Z', '#92bf92')}
      <path fill="#ed8575" d="M11 18Q10 10 19 11L32 10.5V53.5L44 53Q54 55 54 46L53.5 32H11Z"/>
      <path stroke="#fff3c7" stroke-width="2.5" stroke-dasharray="4 6" d="M17 17h30v30H17Z"/>
      <path fill="#ffde88" stroke-width="2.5" d="M32 43C9 27 26 19 32 27C38 19 55 27 32 43Z"/>
    </g>`,
  'workshop-first-save': `
    ${sticker('M14 14H46L52 20V50Q52 54 48 54H16Q12 54 12 50V18Q12 14 14 14Z', '#f6c177')}
    <rect x="20" y="14" width="22" height="14" rx="3" fill="${cream}"/>
    <rect x="19" y="34" width="26" height="16" rx="4" fill="#fff3cf"/>
    ${shine(50,13)}`,
  'workshop-first-export': `
    ${sticker('M12 24H52V48Q52 54 46 54H18Q12 54 12 48Z', '#8ecae6')}
    <path d="M32 10V36M22 20L32 10L42 20" stroke-width="4.5"/>
    <path d="M22 44H42" stroke="#fff3cf" stroke-width="4"/>`,
  'pet-bond-50': `
    ${sticker('M32 54C10 40 8 20 20 14C26 11 30 15 32 19C34 15 38 11 44 14C56 20 54 40 32 54Z', '#ff9aa2')}
    <path d="M21 24Q24 19 29 21" stroke="#fff5f5" stroke-width="3.5"/>
    ${shine(50,15)}`,
};

const lockedShell = sticker('M32 8C10 8-5 56 32 56S54 8 32 8Z', '#eee3d2');
const mystery = `<path stroke-width="5" d="M25 28c0-10 15-10 15-1 0 6-8 6-8 11m0 7v.2"/>`;
const lock = `<path d="M25 32v-4a7 7 0 0 1 14 0v4"/>
  <rect x="21" y="31" width="22" height="16" rx="5" fill="${cream}"/>
  <path stroke-width="4" d="M32 38v3"/>`;

export const badgeIds = Object.keys(designs);

export function badgeView(id: string, earned: boolean) {
  const secret = !earned && id.startsWith('album-');
  const art = earned ? designs[id] : lockedShell + (secret ? mystery : lock);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" stroke="${earned ? cocoa : '#99836e'}" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round" fill="none">${art}</svg>`;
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
