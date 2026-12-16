import './welcome.css';
import type { TaenggeuStage } from '../engine/stage';
import { isTauriRuntime, type PreferencesPatch } from '../platform/bridge';
import type { AppSettings } from '../state/types';

type Step = 'welcomeTap' | 'welcomeHi' | 'welcomeDrag' | 'welcomePet' | 'welcomeMenu';

export function mountWelcome(host: HTMLElement, scene: TaenggeuStage, settings: () => AppSettings,
  t: (key: string) => string, save: (patch: PreferencesPatch) => Promise<void>, open: () => Promise<void>) {
  const root = document.createElement('div');
  root.className = 'welcome';
  root.innerHTML = `
    <button class="parcel" type="button">
      <span class="shell"><i></i><b>✦</b>
        <svg viewBox="0 0 100 130" aria-hidden="true">
          <path d="M6 42 23 52 22 40 37 47 46 36 M23 52 18 59"/>
          <path d="M46 36 57 47 73 38 76 53 95 44 M73 38 69 27"/>
        </svg>
      </span>
    </button>
    <div class="welcome-card" aria-live="polite">
      <div><strong></strong><button type="button">♫</button><button type="button"></button></div>
      <p></p><button type="button"></button>
    </div>`;
  host.append(root);
  const [egg, sound, skip, action] = root.querySelectorAll('button');
  const card = root.querySelector<HTMLElement>('.welcome-card')!;
  const badge = card.querySelector('strong')!;
  const hint = card.querySelector('p')!;
  const canvas = scene.getDomElement();
  let step: Step | undefined;
  let taps = 0;
  let timer = 0;
  let completed = settings().onboardingCompleted;

  for (const event of ['pointerdown', 'pointermove', 'pointerup', 'dblclick', 'contextmenu']) {
    root.addEventListener(event, e => {
      e.stopPropagation();
      if (event === 'contextmenu') e.preventDefault();
    });
  }

  // Prefer the space beside the projected body. Compact windows use the desk area.
  function position(x: number, y: number, radius: number, width: number, height: number) {
    x += parseFloat(canvas.style.translate) || 0;
    const w = card.offsetWidth;
    const side = x + Math.max(radius, step === 'welcomeTap' ? Math.min(108, width * .27) : 0) + 12;
    const beside = side + w < width - 6;
    const left = beside ? side : (width - w) / 2;
    const bottom = height - card.offsetHeight - 6;
    const top = beside ? Math.max(6, y - 54) : bottom;
    card.style.left = Math.round(left) + 'px';
    card.style.top = Math.round(Math.min(top, bottom)) + 'px';
    if (egg.hidden) return;
    const size = Math.min(280, width * .68, (beside ? height : top) * .78);
    egg.style.height = size + 'px';
    egg.style.left = Math.round(beside ? x : width / 2) + 'px';
    egg.style.top = Math.round(beside ? Math.max(size * .62, y) : top * .54) + 'px';
  }

  function render() {
    root.hidden = !step;
    host.classList.toggle('wrapped', step === 'welcomeTap');
    scene.welcomePosition = step ? position : undefined;
    if (!step) return;
    root.dataset.step = step;
    egg.dataset.taps = String(taps);
    egg.hidden = step !== 'welcomeTap' && step !== 'welcomeHi';
    egg.disabled = step !== 'welcomeTap';
    egg.setAttribute('aria-label', t('welcomeTap'));
    hint.textContent = t(step);
    sound.hidden = step !== 'welcomeTap';
    sound.title = t(settings().soundEnabled ? 'soundOn' : 'soundOff');
    sound.setAttribute('aria-label', sound.title);
    sound.setAttribute('aria-pressed', String(settings().soundEnabled));
    skip.textContent = t('welcomeSkip');
    const index = ['welcomeDrag', 'welcomePet', 'welcomeMenu'].indexOf(step);
    badge.textContent = step === 'welcomeHi' ? '✦  ♥  ✦' :
      (timer ? '✓ ' : '✦ ') + (index < 0 ? taps : index + 1) + ' / 3';
    const locked = step === 'welcomeDrag' && settings().positionLocked;
    action.hidden = step !== 'welcomeMenu' && !locked;
    action.textContent = t(locked ? 'unlockPosition' : 'welcomeSettings');
  }

  function show(next?: Step) {
    clearTimeout(timer);
    timer = 0;
    if (!next || next === 'welcomeTap') canvas.style.translate = '';
    step = next;
    render();
  }

  function advance(next: Step, delay: number) {
    timer = window.setTimeout(() => show(next), delay);
    render();
  }

  function replay() {
    taps = 0;
    show('welcomeTap');
  }

  function finish() {
    show();
    void save({ onboardingCompleted: true });
  }

  egg.onclick = () => {
    scene.playShellTap();
    if (++taps < 3) {
      egg.animate([{ rotate: '0deg' }, { rotate: '-9deg' }, { rotate: '7deg' }, { rotate: '0deg' }], 300);
      render();
      return;
    }
    show('welcomeHi');
    scene.playFocusMotion('complete');
    canvas.animate([{ opacity: 0, translate: '0 24px' }, { opacity: 1, translate: '0 0' }], 420);
    for (let i = 0; i < 18; i++) {
      const star = document.createElement('span');
      star.textContent = '✦';
      star.className = 'welcome-star';
      star.style.left = egg.style.left;
      star.style.top = egg.style.top;
      root.append(star);
      const angle = i * Math.PI / 9;
      const distance = egg.offsetHeight * (.46 + .28 * (i % 2));
      const travel = `translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance}px)`;
      star.animate([{ transform: 'scale(.2)' }, { transform: travel, offset: .65 },
        { transform: travel + ' rotate(90deg) scale(0)' }], 820 + i * 20).onfinish = () => star.remove();
    }
    advance('welcomeDrag', 2100);
  };
  sound.onclick = () => void save({ soundEnabled: !settings().soundEnabled });
  skip.onclick = finish;
  action.onclick = () => {
    if (step === 'welcomeDrag') void save({ positionLocked: false });
    else {
      finish();
      void open();
    }
  };
  scene.onHeadStroke = () => {
    if (step === 'welcomePet' && !timer) advance('welcomeMenu', 720);
  };
  window.addEventListener('storage', event => {
    if (event.key === 'taenggeu.replayWelcome' && event.newValue) replay();
  });
  function moved() {
    if (step !== 'welcomeDrag' || timer) return;
    scene.playFocusMotion('stretch-done');
    advance('welcomePet', 750);
  }

  // Temporarily move the preview instead of orbiting the camera during the drag lesson.
  if (!isTauriRuntime) canvas.addEventListener('pointerdown', event => {
    if (step !== 'welcomeDrag' || timer || event.button !== 0 || settings().positionLocked ||
        scene.hitTestInteractive(event.clientX, event.clientY).target !== 'character') return;
    event.stopImmediatePropagation();
    canvas.setPointerCapture(event.pointerId);
    let distance = 0;
    function move(e: PointerEvent) {
      if (e.pointerId !== event.pointerId || step !== 'welcomeDrag') return;
      const dx = Math.max(-60, Math.min(60, e.clientX - event.clientX));
      const dy = Math.max(-48, Math.min(48, e.clientY - event.clientY));
      distance = Math.hypot(dx, dy);
      canvas.style.translate = `${dx}px ${dy}px`;
    }
    function end(e: PointerEvent) {
      if (e.pointerId !== event.pointerId) return;
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', end);
      canvas.removeEventListener('pointercancel', end);
      if (e.type === 'pointerup' && distance > 5) moved();
      else canvas.style.translate = '';
    }
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }, true);

  if (completed) show();
  else replay();
  return {
    replay,
    sync() {
      const previous = completed;
      completed = settings().onboardingCompleted;
      if (previous && !completed) replay();
      else if (!previous && completed) show();
      else render();
    },
    moved,
    menu() {
      if (step === 'welcomeMenu') finish();
    },
  };
}
