import './common.css';
import { startSky } from './sky';
import './home.css';
import { initSiteLanguage, t } from './i18n';
import { renderDownloads } from './downloadMain';

const root = document.documentElement;
const gift = document.querySelector<HTMLButtonElement>('#gift')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let repaint: (() => void) | undefined;

const poster = gift.querySelector('img')!;
function updateGift() {
  const festive = root.dataset.season === 'christmas';
  gift.setAttribute('aria-label', t(festive ? 'playGift' : 'playShell'));
  const src = festive ? '/assets/christmas-shell.webp' : '/assets/classic-shell.webp';
  if (poster.getAttribute('src') !== src) poster.src = src;
  repaint?.();
}
startSky(updateGift);
initSiteLanguage(() => {
  updateGift();
  renderDownloads();
});

gift.addEventListener('click', event => {
  if (event.detail && Math.abs(event.offsetX / gift.clientWidth - .5) > .2) return;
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

// Keep the pre-rendered shell and all downloads usable without WebGL.
void import('./winterScene').then(({ mountGift }) => mountGift(gift, reduced))
  .then(draw => { repaint = draw; })
  .catch(error => console.warn('Using the static Christmas shell', error));
