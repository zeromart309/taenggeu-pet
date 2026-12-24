import './home.css';
import { initSiteLanguage, t } from './i18n';
import { renderDownloads } from './downloadMain';

const root = document.documentElement;
const theme = document.querySelector<HTMLButtonElement>('#theme')!;
const gift = document.querySelector<HTMLButtonElement>('#gift')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let manual = false;
let repaint: (() => void) | undefined;

function setNight(night: boolean) {
  root.dataset.theme = night ? 'night' : 'day';
  theme.textContent = t(night ? 'day' : 'night');
  repaint?.();
}

function followClock() {
  const hour = new Date().getHours();
  if (!manual) setNight(hour < 6 || hour >= 18);
}

followClock();
window.setInterval(followClock, 60000);
theme.onclick = () => {
  manual = true;
  setNight(root.dataset.theme !== 'night');
};
initSiteLanguage(() => {
  theme.textContent = t(root.dataset.theme === 'night' ? 'day' : 'night');
  renderDownloads();
});

gift.addEventListener('click', () => {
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
