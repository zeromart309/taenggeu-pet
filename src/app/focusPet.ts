import '../focus.css';
import type { TaenggeuStage } from '../engine/stage';
import type { Language } from '../i18n';
import { actions, FocusClock, habits, minute, type Action, type Habit } from '../state/focus';
import { copy, preference } from './focusCopy';

export function actionLabel(language: Language, action: Action) {
  const t = copy[language];
  return action === '25' || action === '45' ? action + ' ' + t.unit : t[action];
}

export function mountFocusPet(host: HTMLElement, scene: TaenggeuStage, language: () => Language,
  quiet: () => boolean, nativeMuted: () => Promise<boolean>) {
  const clock = new FocusClock();
  const bar = document.createElement('div');
  const bubble = document.createElement('div');
  bar.className = 'focus-pill focus-timer';
  bubble.className = 'focus-pill focus-message';
  bar.hidden = bubble.hidden = true;
  bar.innerHTML = '<strong></strong><button></button><button>■</button>';
  bubble.innerHTML = '<span></span><div><button></button><button></button></div>';
  host.append(bar, bubble);
  for (const el of [bar, bubble]) el.onpointerdown = e => e.stopPropagation();
  const [pause, stop] = bar.querySelectorAll('button');
  const [done, later] = bubble.querySelectorAll('button');
  let showing: Habit | 'complete' | undefined;
  let expires = 0;
  let checking = false;

  function hide() {
    showing = undefined;
    bubble.hidden = true;
  }
  function configure(h: Habit) {
    if (showing === h) hide();
    const pref = preference(h);
    clock.schedule(h, pref.enabled ? pref.minutes : 0, Date.now());
  }
  habits.forEach(configure);
  window.addEventListener('storage', e => {
    for (const h of habits) if (!e.key || e.key.startsWith(preference(h).key)) configure(h);
  });

  function answer(snooze: boolean) {
    if (!showing || showing === 'complete' || quiet()) return;
    clock.schedule(showing, snooze ? 10 : preference(showing).minutes, Date.now());
    scene.playFocusMotion(snooze ? null : `${showing}-done`);
    hide();
  }
  done.onclick = () => answer(false);
  later.onclick = () => answer(true);

  async function tick() {
    const now = Date.now();
    const t = copy[language()];
    const remaining = clock.paused || clock.deadline - now;
    scene.setFocused(clock.deadline > now);
    bar.hidden = remaining <= 0 || quiet();
    if (!bar.hidden) {
      const seconds = Math.ceil(remaining / 1000);
      bar.firstElementChild!.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      pause.textContent = clock.paused ? '▶' : 'Ⅱ';
      pause.title = t.toggle.split(' / ')[clock.paused ? 1 : 0];
      stop.title = t.stop;
    }
    if (quiet()) {
      if (showing && showing !== 'complete') clock.schedule(showing, 1, now);
      if (showing) scene.playFocusMotion(null);
      hide();
      return;
    }
    if (showing && now >= expires) hide();
    if (showing) {
      const i = showing === 'complete' ? -1 : habits.indexOf(showing);
      bubble.firstElementChild!.textContent = i < 0 ? t.complete : t.prompts[i];
      done.textContent = t.done[i] ?? '';
      later.textContent = t.later;
      return;
    }
    const event = clock.pending(now);
    if (!event || checking) return;
    checking = true;
    const muted = await nativeMuted().catch(() => true);
    checking = false;
    if (muted || quiet() || clock.pending(Date.now()) !== event) return;
    present(event);
  }

  function present(event: Habit | 'complete') {
    const now = Date.now();
    showing = event;
    expires = now + 12000;
    clock.nextBubble = now + minute;
    if (event === 'complete') {
      clock.deadline = clock.paused = 0;
    } else {
      clock.schedule(event, preference(event).minutes, now);
    }
    scene.playFocusMotion(event);
    bubble.getAnimations().forEach(animation => { animation.currentTime = 0; });
    bubble.lastElementChild!.toggleAttribute('hidden', event === 'complete');
    bubble.hidden = false;
    void tick();
  }
  function command(action: Action) {
    if (!actions.includes(action)) return;
    if (showing === 'complete') {
      hide();
      scene.playFocusMotion(null);
    }
    clock.command(action, preference('custom').minutes, Date.now());
    void tick();
  }
  pause.onclick = () => command('toggle');
  stop.onclick = () => command('stop');
  window.setInterval(tick, 1000);
  document.addEventListener('visibilitychange', tick);
  return {
    command, tick, hide,
    preview: present,
    status: () => showing ?? (clock.paused ? 'paused' : clock.deadline > Date.now() ? 'running' : 'off'),
  };
}
