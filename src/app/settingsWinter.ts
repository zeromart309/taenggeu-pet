import { isWinter } from '../season';
import { burstAtElement } from '../emojiFx';
import './settingsWinter.css';

export function bindSettingsWinter() {
  const root = document.documentElement;
  const scene = document.querySelector<HTMLElement>('.winter-landscape')!;
  const charm = document.querySelector<HTMLButtonElement>('#winter-charm')!;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const symbols = ['⛄', '🧣', '☕️', '🧤', '❄️'];
  let index = 0;
  let last = -Infinity;
  charm.onclick = () => {
    const now = performance.now();
    if (now - last < 350) return;
    last = now;
    if (!reduced.matches) {
      burstAtElement(charm, ['❄️', symbols[index], '✨'], 7);
      charm.animate([{ transform: 'rotate(-12deg)' }, { transform: 'rotate(10deg)' }, { transform: 'none' }], { duration: 340 });
    }
    index = (index + 1) % symbols.length;
    charm.textContent = symbols[index];
  };

  function refresh() {
    const winter = isWinter(new Date());
    root.toggleAttribute('data-winter', winter);
    charm.hidden = scene.hidden = !winter;
    if (!winter || reduced.matches) {
      scene.replaceChildren();
    } else if (!scene.childElementCount) {
      for (let i = 0; i < 22; i++) {
        const flake = document.createElement('i');
        const size = 2 + i % 3;
        flake.style.cssText = `left:${Math.random() * 100}%;width:${size}px;height:${size}px;
          animation-duration:${28 / size}s;animation-delay:-${Math.random() * 16}s`;
        scene.append(flake);
      }
    }
    scene.classList.toggle('paused', document.hidden);
  }
  reduced.addEventListener('change', refresh);
  document.addEventListener('visibilitychange', refresh);
  window.setInterval(refresh, 60000);
  refresh();
}
