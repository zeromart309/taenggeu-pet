const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

export function sceneAt(date: Date) {
  const minutes = date.getHours() * 60 + date.getMinutes();
  const theme = minutes < 300 || minutes >= 1110 ? 'night'
    : minutes < 420 ? 'dawn' : minutes < 990 ? 'day' : 'dusk';
  const christmas = date.getMonth() === 11 || (date.getMonth() === 0 && date.getDate() <= 5);
  return { theme, christmas };
}

function snow(sky: HTMLElement) {
  const flakes = Array.from({ length: 80 }, () => {
    const flake = document.createElement('i');
    const size = 2 + Math.random() * 4;
    flake.style.cssText = `left:${100 * Math.random()}%;width:${size}px;height:${size}px;opacity:${size / 7};
      animation-duration:${100 / size}s;animation-delay:-${Math.random() * 50}s`;
    sky.append(flake);
    return flake;
  });
  let pending = false;
  window.addEventListener('pointermove', event => {
    if (pending || reduced.matches || event.pointerType === 'touch' || root.dataset.season !== 'christmas') return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      for (const flake of flakes) {
        const { x, y } = flake.getBoundingClientRect();
        const dx = x - event.clientX;
        if (Math.hypot(dx, y - event.clientY) > 72 || flake.dataset.moving) continue;
        flake.dataset.moving = '1';
        flake.animate([{ translate: '0' }, { translate: `${dx < 0 ? -48 : 48}px -14px`, offset: .35 },
          { translate: '0' }], { duration: 1150, easing: 'ease-out' }).onfinish = () => delete flake.dataset.moving;
      }
    });
  });
}

export function startSky(change?: () => void) {
  const sky = document.querySelector<HTMLElement>('.sky')!;
  const preview = import.meta.env.DEV && new URLSearchParams(location.search).get('preview');
  let hasSnow = false;
  function update() {
    if (document.hidden) return;
    const { theme, christmas } = sceneAt(preview && Number.isFinite(Date.parse(preview)) ? new Date(preview) : new Date());
    const season = christmas ? 'christmas' : 'classic';
    if (theme === root.dataset.theme && season === root.dataset.season) return;
    const apply = () => {
      root.dataset.theme = theme;
      root.dataset.season = season;
      if (christmas && !hasSnow) {
        snow(sky);
        hasSnow = true;
      }
      const color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (color) color.content = getComputedStyle(root).getPropertyValue('--paper').trim();
      change?.();
    };
    if (root.dataset.theme && !reduced.matches && document.startViewTransition) {
      document.startViewTransition(apply);
    } else {
      apply();
    }
  }
  update();
  window.setInterval(update, 30000);
  document.addEventListener('visibilitychange', () => {
    root.classList.toggle('paused', document.hidden);
    update();
  });
  window.addEventListener('pageshow', update);
}
