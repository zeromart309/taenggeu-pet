import './common.css';
import { startSky } from './sky';
import './home.css';
import { initSiteLanguage, t } from './i18n';
import { renderDownloads } from './downloadMain';
import { burstAtElement, burstEmojis, emojiSpan } from './emojiFx';

const root = document.documentElement;
const gift = document.querySelector<HTMLButtonElement>('#gift')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let repaint: (() => void) | undefined;
let lastStreakTap = 0;
let tapStreak = 0;

const poster = gift.querySelector('img')!;
const charmsBySeason = {
  christmas: [['🎄', ['🎄', '✨', '🌟']], ['🎁', ['🎁', '🎀', '✨']], ['🍪', ['🍪', '🥛', '✨']],
    ['⛄', ['❄️', '⛄', '🧣']], ['🔔', ['🔔', '✨', '🎵']], ['❄️', ['❄️', '❄️', '✨']]],
  classic: [['🌱', ['🌱', '🍃', '✨']], ['🌤️', ['☀️', '🌤️', '✨']], ['🍋', ['🍋', '💛', '✨']],
    ['✨', ['✨', '🌟', '💫']], ['🌼', ['🌼', '🌸', '🌿']], ['🫧', ['🫧', '💧', '✨']]],
} as const;
const floaties = document.createElement('div');
floaties.className = 'floaties';
gift.closest('.winter')!.append(floaties);

function renderCharms(season: string) {
  if (floaties.dataset.season === season) return;
  floaties.dataset.season = season;
  const charms = season === 'christmas' ? charmsBySeason.christmas : charmsBySeason.classic;
  floaties.replaceChildren(...charms.map(([icon, palette]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'floaty';
    button.setAttribute('aria-label', icon);
    button.textContent = icon;
    button.addEventListener('click', () => {
      burstAtElement(button, [...palette], 12);
      rockGift();
    });
    return button;
  }));
}

function rockGift() {
  if (reduced.matches) return;
  gift.animate([
    { transform: 'rotate(0)' }, { transform: 'rotate(-3.5deg)' },
    { transform: 'rotate(2.5deg)' }, { transform: 'rotate(-1.2deg)' }, { transform: 'rotate(0)' },
  ], { duration: 600, easing: 'ease-out' });
}

function updateGift() {
  const festive = root.dataset.season === 'christmas';
  gift.setAttribute('aria-label', t(festive ? 'playGift' : 'playShell'));
  const src = festive ? '/assets/christmas-shell.webp' : '/assets/classic-shell.webp';
  if (poster.getAttribute('src') !== src) poster.src = src;
  renderCharms(festive ? 'christmas' : 'classic');
  repaint?.();
}
startSky(updateGift);
initSiteLanguage(() => {
  updateGift();
  renderDownloads();
});

gift.addEventListener('click', event => {
  if (event.detail && Math.abs(event.offsetX / gift.clientWidth - .5) > .2) return;
  const festive = root.dataset.season === 'christmas';
  const box = gift.getBoundingClientRect();
  const x = event.detail ? box.left + (event.clientX - box.left) : box.left + box.width / 2;
  const y = event.detail ? box.top + (event.clientY - box.top) : box.top + box.height * .45;
  const now = performance.now();
  tapStreak = now - lastStreakTap < 650 ? tapStreak + 1 : 1;
  lastStreakTap = now;
  if (tapStreak === 3) {
    tapStreak = 0;
    burstEmojis(x, y, ['🎉', '🌈', '✨', '💖', '🎄', '⭐'], 26);
  } else {
    burstEmojis(x, y, festive ? ['❄️', '✨', '🎄', '⭐', '🎁', '🍪'] : ['✨', '💛', '🌟', '🫧', '🌼'], 13);
  }
  if (reduced.matches) return;
  if (!repaint) gift.animate([
    { transform: 'rotate(0)' }, { transform: 'rotate(-3deg)' },
    { transform: 'rotate(2deg)' }, { transform: 'rotate(0)' },
  ], { duration: 540 });
  for (let i = 0; i < 24; i++) {
    const flake = document.createElement('i');
    gift.append(flake);
    const x = (i % 2 ? 1 : -1) * (18 + Math.random() * 26) * gift.clientWidth / 100;
    const y = (Math.random() + .15) * -gift.clientHeight * .52;
    flake.animate([
      { opacity: 0 },
      { transform: `translate(${x * .7}px,${y}px)`, opacity: 1, offset: .4 },
      { transform: `translate(${x}px,${y + 110}px)`, opacity: 0 },
    ], { duration: 800 + Math.random() * 650, easing: 'ease-out' }).onfinish = () => flake.remove();
  }
});

// Soft sparkle trail over the winter sky (pointer devices only, gently throttled).
let lastTrail = 0;
const winter = gift.closest<HTMLElement>('.winter')!;
winter.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch' || reduced.matches) return;
  const now = performance.now();
  if (now - lastTrail < 130) return;
  lastTrail = now;
  const spark = emojiSpan(root.dataset.season === 'christmas' ? (Math.random() > .5 ? '✨' : '❄️') : '✨', 'fx-emoji trail');
  spark.style.cssText = `left:${event.clientX + (Math.random() - .5) * 16}px;top:${event.clientY + (Math.random() - .5) * 16}px;font-size:${10 + Math.random() * 6}px`;
  document.body.append(spark);
  spark.animate([
    { transform: 'translate(-50%, -50%) scale(.6)', opacity: .85 },
    { transform: `translate(-50%, ${-28 - Math.random() * 20}px) scale(1.05)`, opacity: 0 },
  ], { duration: 850, easing: 'ease-out' }).onfinish = () => spark.remove();
});

// Keep the pre-rendered shell and all downloads usable without WebGL.
void import('./winterScene').then(({ mountGift }) => mountGift(gift, reduced))
  .then(draw => { repaint = draw; })
  .catch(error => console.warn('Using the static Christmas shell', error));
