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
  quiet: () => boolean, nativeMuted: () => Promise<boolean>, onComplete: () => void) {
  const clock = new FocusClock();
  const bar = document.createElement('div');
  const bubble = document.createElement('div');
  const glow = document.createElement('div');
  glow.className = 'focus-glow';
  glow.hidden = true;
  host.prepend(glow);
  bar.className = 'focus-timer';
  bubble.className = 'focus-pill focus-message';
  bar.hidden = bubble.hidden = true;
  bar.innerHTML = '<strong></strong><div><button></button><button>■</button></div><i aria-hidden="true"></i>';
  bubble.innerHTML = '<span></span><div><button></button><button></button></div>';
  host.append(bar, bubble);
  for (const el of [bar, bubble]) el.onpointerdown = e => e.stopPropagation();
  const [pause, stop] = bar.querySelectorAll('button');
  const [done, later] = bubble.querySelectorAll('button');
  let showing: Habit | 'complete' | undefined;
  let expires = 0;
  let checking = false;

  let centerX = 0, centerY = 0, bodyRadius = 0;
  let glowX = -Infinity, glowY = -Infinity, glowRadius = 0;
  let barX = -Infinity, barY = -Infinity;
  let fraction = 1;
  let paired = false;
  function position(x: number, y: number, radius: number, width: number, height: number) {
    centerX = x;
    centerY = y;
    bodyRadius = radius;
    if (Math.abs(x - glowX) >= .5 || Math.abs(y - glowY) >= .5 || Math.abs(radius - glowRadius) >= .5) {
      glowX = x;
      glowY = y;
      glowRadius = radius;
      // A fixed 380px gradient represents a body radius of 100px.
      glow.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${radius / 100})`;
    }
    if (!paired) {
      const left = Math.max(44, Math.min(width - 44, x + radius * 1.16 + 16));
      const top = Math.max(6, Math.min(height - 70, y - radius * 1.06 - 8));
      if (Math.abs(left - barX) >= .5 || Math.abs(top - barY) >= .5) {
        barX = left;
        barY = top;
        bar.style.setProperty('--timer-position', `translate3d(${left - 39}px, ${top}px, 0)`);
      }
    }
    if (bar.hidden) glow.hidden = bar.hidden = false;
  }
  const focusHud = { position, progress: () => fraction };
  host.addEventListener('pointermove', e => {
    if (bar.hidden) return;
    const bounds = host.getBoundingClientRect();
    bar.classList.toggle('near', Math.hypot(e.clientX - bounds.left - centerX,
      e.clientY - bounds.top - centerY) <= bodyRadius);
  });
  host.addEventListener('pointerleave', () => bar.classList.remove('near'));

  function hide() {
    showing = undefined;
    bubble.hidden = true;
  }
  function configure(h: Habit) {
    if (showing === h) {
      if (h === 'water') scene.playFocusMotion(null);
      hide();
    }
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
    if (clock.takeCompletion(now)) onComplete();
    const remaining = clock.paused || clock.deadline - now;
    scene.setFocused(clock.deadline > now);
    if (remaining <= 0 || quiet()) {
      scene.focusHud = undefined;
      glow.hidden = bar.hidden = true;
      bar.classList.remove('near');
    } else {
      // Share the clock tick with the progress ring, including pause/resume and clock jumps.
      const next = Math.max(0, Math.min(1, remaining / clock.duration));
      if (next !== fraction) {
        fraction = next;
        bar.style.setProperty('--remaining', String(fraction));
      }
      scene.focusHud = focusHud;
      glow.classList.toggle('paused', !!clock.paused);
      bar.classList.toggle('paused', !!clock.paused);
      const seconds = Math.ceil(remaining / 1000);
      bar.firstElementChild!.textContent = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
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
      clock.command('stop', 0, now);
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
    setMusicVisible(visible: boolean) { paired = visible; },
    preview: present,
    status: () => showing ?? (clock.paused ? 'paused' : clock.deadline > Date.now() ? 'running' : 'off'),
  };
}
