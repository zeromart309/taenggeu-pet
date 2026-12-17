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
          <path d="M46 36 37 47 22 40 23 52 0 42"/>
          <path d="M46 36 57 47 73 38 76 53 100 44 M73 38 69 27 M23 52 18 59"/>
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
  const lid = egg.querySelector('.shell')!;
  egg.append(lid.cloneNode(true));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let projection = { x: 0, y: 0, radius: 0 };
  let entrance: Animation | undefined;
  let cancelDrag: (() => void) | undefined;
  let step: Step | undefined;
  let taps = 0;
  let replied = false;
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
    projection = { x, y, radius };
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
    if (step === 'welcomeHi' && entrance) return;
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
    root.classList.toggle('busy', !!timer);
    const success = !!timer && step !== 'welcomeTap' && step !== 'welcomeHi';
    root.classList.toggle('success', success);
    egg.dataset.taps = String(taps);
    egg.hidden = step !== 'welcomeTap' && step !== 'welcomeHi';
    egg.disabled = step !== 'welcomeTap';
    egg.setAttribute('aria-disabled', String(!!timer));
    const message = step === 'welcomeTap' ? ['welcomeTap', replied ? 'welcomeEcho' : 'welcomeTap', 'welcomeLight'][taps]
      : success ? step + 'Done' : step;
    hint.textContent = t(message);
    egg.setAttribute('aria-label', hint.textContent);
    sound.hidden = step !== 'welcomeTap';
    sound.title = t(settings().soundEnabled ? 'soundOn' : 'soundOff');
    sound.setAttribute('aria-label', sound.title);
    sound.setAttribute('aria-pressed', String(settings().soundEnabled));
    skip.textContent = t('welcomeSkip');
    const index = ['welcomeDrag', 'welcomePet', 'welcomeMenu'].indexOf(step);
    badge.textContent = step === 'welcomeHi' ? '✦  ♥  ✦' :
      (success ? '✓ ' : '✦ ') + (index < 0 ? taps : index + 1) + ' / 3';
    const locked = step === 'welcomeDrag' && settings().positionLocked;
    action.hidden = !!timer || (step !== 'welcomeMenu' && !locked);
    action.textContent = t(locked ? 'unlockPosition' : 'welcomeSettings');
  }

  function show(next?: Step) {
    cancelDrag?.();
    entrance?.cancel();
    entrance = undefined;
    clearTimeout(timer);
    timer = 0;
    if (!next || next === 'welcomeTap') canvas.style.translate = '';
    step = next;
    render();
  }

  function after(delay: number, callback: () => void) {
    timer = window.setTimeout(() => {
      timer = 0;
      callback();
    }, delay);
    render();
  }

  function replay() {
    taps = 0;
    replied = false;
    show('welcomeTap');
  }

  function finish() {
    show();
    void save({ onboardingCompleted: true });
  }

  egg.onclick = () => {
    if (timer || step !== 'welcomeTap') return;
    scene.playShellTap();
    taps++;
    if (taps === 1) {
      // Leave a beat of silence between the visitor's knock and the reply.
      after(320, () => {
        replied = true;
        scene.playShellTap();
        after(400, render);
      });
    } else if (taps === 2) {
      after(740, render);
    } else {
      show('welcomeHi');
      if (!reduced.matches) {
        const origin = egg.getBoundingClientRect();
        const body = canvas.getBoundingClientRect();
        // Hold the face behind the lower shell before settling onto the desk.
        const { x, y, radius } = projection;
        const scale = Math.min(2, origin.height * .31 / Math.max(1, radius));
        const dx = origin.left + origin.width / 2 - body.left - x;
        const dy = origin.top + origin.height * .42 - body.top - y;
        const peek = `translate(${dx}px, ${dy}px) scale(${scale})`;
        const pivot = `${x}px ${y}px`;
        const mask = `circle(${radius * 1.25}px at ${pivot})`;
        entrance = canvas.animate([
          { opacity: 0, transform: peek, clipPath: mask, offset: .08 },
          { opacity: 1, transform: peek + ' rotate(-7deg)', clipPath: mask, offset: .34 },
          { opacity: 1, transform: peek + ' rotate(3deg)', clipPath: mask, offset: .63 },
          { opacity: 1, transform: 'translateY(-2%)', clipPath: `circle(150% at ${pivot})`, offset: .92 },
          { opacity: 1, transform: 'none', clipPath: `circle(150% at ${pivot})` },
        ].map(frame => ({ ...frame, transformOrigin: pivot })),
        { duration: 1280, easing: 'ease-in-out', fill: 'backwards' });
        scene.playFocusMotion('complete');
      }
      after(reduced.matches ? 900 : 2050, () => show('welcomeDrag'));
    }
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
    if (step === 'welcomePet' && !timer) after(1050, () => show('welcomeMenu'));
  };
  window.addEventListener('storage', event => {
    if (event.key === 'taenggeu.replayWelcome' && event.newValue) replay();
  });
  function moved() {
    if (step !== 'welcomeDrag' || timer) return;
    if (!reduced.matches) scene.playFocusMotion('stretch-done');
    after(1100, () => show('welcomePet'));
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
      cancelDrag?.();
      if (e.type === 'pointerup' && distance > 5) moved();
      else canvas.style.translate = '';
    }
    cancelDrag = () => {
      cancelDrag = undefined;
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', end);
      canvas.removeEventListener('pointercancel', end);
      canvas.removeEventListener('lostpointercapture', end);
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener('lostpointercapture', end);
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
    menu(onCharacter: boolean, popup: (anchor?: number) => void) {
      if (!step) return popup();
      if (step !== 'welcomeMenu' || timer || !onCharacter) return;
      if (!reduced.matches) scene.playFocusMotion('complete');
      after(1100, () => {
        finish();
        const { x, radius } = projection;
        const center = canvas.getBoundingClientRect().left + x;
        popup(center > window.innerWidth / 2 ? 8 : center + radius + 12);
      });
    },
  };
}
