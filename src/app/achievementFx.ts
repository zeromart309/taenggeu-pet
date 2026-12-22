import { badgeIcon, badgeView, effectOn, specialBadge } from './badges';
import { BUILTIN_PRESETS } from '../workshop/catalog';
import rewards from '../workshop/rewards.json';

const catalog: Record<string, string> = rewards;

export function mountAchievementFx(
  host: HTMLElement,
  t: (key: string) => string,
  quiet: () => boolean,
  muted: () => Promise<boolean>,
  cheer: (motion: boolean, sound: boolean, special: boolean) => void,
  open: (destination: string) => void,
) {
  const toast = document.createElement('div');
  toast.className = 'unlock-pill';
  toast.setAttribute('role', 'status');
  toast.hidden = true;
  for (const event of ['pointerdown', 'pointerup', 'click', 'dblclick']) {
    toast.addEventListener(event, (e) => e.stopPropagation());
  }
  host.append(toast);
  const queue = new Set<string>();
  let checking = false,
    timer = 0,
    retry = 0;
  function dismiss() {
    clearTimeout(timer);
    toast.hidden = true;
    toast.replaceChildren();
    host.classList.remove('celebrating');
    if (queue.size) void show();
  }
  function defer() {
    if (!toast.hidden) dismiss();
  }
  async function show() {
    if (quiet()) return defer();
    if (!queue.size || checking || !toast.hidden) return;
    checking = true;
    const blocked = await muted().catch(() => true);
    checking = false;
    clearTimeout(retry);
    if (blocked || quiet()) {
      retry = window.setTimeout(show, 1000);
      return;
    }
    const ids = [...queue];
    queue.clear();
    const id = ids[0],
      single = ids.length === 1;
    const motion = effectOn('albumMotion') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sets = BUILTIN_PRESETS.filter((p) => ids.includes(catalog[p.presetId]));
    cheer(motion, effectOn('albumSound'), ids.some(specialBadge));
    if (motion) localStorage.setItem('taenggeu.albumFlash', JSON.stringify({ ids, at: Date.now() }));
    if (!effectOn('albumNotice')) return;
    const copy = document.createElement('span'),
      title = document.createElement('strong');
    title.textContent = single ? t('achievement.' + id) : t('albumMore') + ' × ' + ids.length;
    copy.append(
      title,
      single
        ? t('memory.' + id)
        : ids
            .slice(0, 3)
            .map((i) => t('achievement.' + i))
            .join(' · ') + (ids.length > 3 ? '…' : ''),
    );
    if (sets.length) {
      const line = document.createElement('strong');
      line.textContent =
        t('claimed') + ' · ' + (single ? t(sets[0].presetId) : t('albumSets') + ' × ' + sets.length);
      copy.append(line);
    }
    const actions = document.createElement('div');
    function action(label: string, destination: string) {
      const b = document.createElement('button');
      b.textContent = t(label);
      b.onclick = () => {
        if (!quiet()) {
          dismiss();
          open(destination);
        }
      };
      actions.append(b);
    }
    action('albumDetail', single ? id : '');
    if (single && sets.length) action('ticketTry', id + '/try');
    toast.replaceChildren(badgeIcon(badgeView(id, true).src), copy, actions);
    toast.style.animation = motion ? '' : 'none';
    host.classList.add('celebrating');
    toast.hidden = false;
    if (motion) {
      for (let i = 0; i < 36; i++) {
        const spark = document.createElement('i');
        const angle = (Math.PI * 2 * i) / 36;
        const radius = (0.22 + Math.random() * 0.24) * Math.min(host.clientWidth, host.clientHeight);
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        spark.setAttribute('aria-hidden', 'true');
        spark.textContent = i % 3 ? '✦' : '•';
        toast.append(spark);
        spark.animate(
          [
            { transform: 'translate(0,0) scale(.2)' },
            { transform: `translate(${x}px,${y}px) rotate(110deg)`, offset: 0.54 },
            { transform: `translate(${x * 1.3}px,${y + 76}px) rotate(210deg)`, opacity: 0 },
          ],
          { duration: 950 + Math.random() * 500, easing: 'ease-out', fill: 'forwards' },
        );
      }
    }

    timer = window.setTimeout(dismiss, 7200);
  }
  document.addEventListener('visibilitychange', show);
  return {
    defer,
    show,
    enqueue(...ids: string[]) {
      ids.forEach((id) => queue.add(id));
      void show();
    },
  };
}
