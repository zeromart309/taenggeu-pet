import { badgeIcon, badgeView } from './badges';
import rewards from '../workshop/rewards.json';

export function mountAchievementFx(host: HTMLElement, translate: (key: string) => string,
  quiet: () => boolean, muted: () => Promise<boolean>, cheer: () => void, open: () => void) {
  const queue: string[] = [];
  let checking = false;
  const toast = document.createElement('button');
  toast.className = 'unlock-pill';
  toast.hidden = true;
  toast.onpointerdown = e => e.stopPropagation();
  toast.onclick = () => {
    if (quiet()) return;
    dismiss();
    open();
  };
  host.append(toast);
  let timer = 0;
  let retry: number | undefined;
  function retryPending() {
    clearTimeout(retry);
    if (queue.length && !document.hidden && !quiet()) retry = window.setTimeout(show, 500);
  }
  function dismiss(consume = true) {
    clearTimeout(timer);
    if (consume && !toast.hidden) queue.shift();
    toast.hidden = true;
    host.classList.remove('celebrating');
    toast.replaceChildren();
    retryPending();
  }
  function defer() {
    if (toast.hidden) return;
    dismiss(false);
  }
  async function show() {
    if (quiet()) return defer();
    if (!queue.length || !toast.hidden || checking) return;
    checking = true;
    const blocked = await muted().catch(() => true);
    checking = false;
    if (blocked || quiet()) return retryPending();
    const id = queue[0];
    const badge = badgeView(id, true);
    const copy = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = translate(badge.label);
    copy.append('🏆 ' + translate('achievementUnlocked'), title);
    const action = document.createElement('b');
    action.textContent = translate(Object.values(rewards).includes(id) ? 'claimWear' : 'myAchievements');
    toast.replaceChildren(badgeIcon(badge.src), copy, action);
    host.classList.add('celebrating');
    toast.hidden = false;
    cheer();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (let i = 0; i < 36; i++) {
        const spark = document.createElement('i');
        const angle = Math.PI * 2 * i / 36;
        const radius = (.22 + Math.random() * .24) * Math.min(host.clientWidth, host.clientHeight);
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        spark.setAttribute('aria-hidden', 'true');
        spark.textContent = i % 3 ? '✦' : '•';
        toast.append(spark);
        spark.animate([
          { transform: 'translate(0,0) scale(.2)' },
          { transform: `translate(${x}px,${y}px) rotate(110deg)`, offset: .54 },
          { transform: `translate(${x*1.3}px,${y+76}px) rotate(210deg)`, opacity: 0 },
        ], { duration: 950 + Math.random() * 500, easing: 'ease-out', fill: 'forwards' });
      }
    }
    timer = window.setTimeout(dismiss, 5200);
  }
  document.addEventListener('visibilitychange', show);
  return {
    defer,
    show,
    enqueue(id: string) { queue.push(id); void show(); },
  };
}
