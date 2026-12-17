import './welcome.css';
import { claimDecemberGift } from './decemberGift';
import type { CameraOrbit } from '../engine/cameraPresets';
import type { TaenggeuStage } from '../engine/stage';
import { isTauriRuntime, type PreferencesPatch, type SettingsDestination } from '../platform/bridge';
import type { AppSettings } from '../state/types';

type Step = 'welcomeTap' | 'welcomeHi' | 'welcomeDrag' | 'welcomePet' | 'welcomeMenu' | 'welcomeOrbit' | 'welcomeExplore';

export function mountWelcome(host: HTMLElement, scene: TaenggeuStage, settings: () => AppSettings,
  t: (key: string) => string, save: (patch: PreferencesPatch) => Promise<void>,
  open: (target?: SettingsDestination) => Promise<void>, platform: string, clearFeedback: () => void) {
  const root = document.createElement('div');
  root.className = 'welcome';
  root.innerHTML = `
    <button class="parcel" type="button"></button>
    <div class="welcome-card" aria-live="polite">
      <div><strong></strong><button type="button">♫</button><button type="button"></button></div>
      <p></p>
      <details><summary></summary><span></span></details>
      <details class="welcome-focus"><summary></summary><span></span><button type="button"></button></details>
      <button type="button"></button> <button type="button"></button>
    </div>`;
  host.append(root);
  const [egg, sound, skip, duration, action, skins] = root.querySelectorAll('button');
  const card = root.querySelector<HTMLElement>('.welcome-card')!;
  const badge = card.querySelector('strong')!;
  const hint = card.querySelector('p')!;
  const [details, focus] = card.querySelectorAll('details');
  const canvas = scene.getDomElement();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let projection = { x: 0, radius: 0 };
  let cancelDrag: (() => void) | undefined;
  let step: Step | undefined;
  const music = isTauriRuntime && (platform === 'macos' || platform === 'windows');
  let awaitingMenu = false;
  let originalView: CameraOrbit | undefined;
  let gift = false;
  let run = 0;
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
    projection = { x, radius };
    x += parseFloat(canvas.style.translate) || 0;
    const w = card.offsetWidth;
    const side = x + radius + 12;
    const beside = side + w < width - 6;
    const left = beside ? side : (width - w) / 2;
    const bottom = height - card.offsetHeight - 6;
    const top = beside ? Math.max(6, y - 54) : bottom;
    card.style.left = Math.round(left) + 'px';
    card.style.top = Math.round(Math.min(top, bottom)) + 'px';
    if (egg.hidden) return;
    egg.style.height = Math.max(44, radius * 2.4) + 'px';
    egg.style.left = x + 'px';
    egg.style.top = y + 'px';
  }

  function render() {
    root.hidden = !step || awaitingMenu;
    const phase = step === 'welcomeHi' ? 'open' : step !== 'welcomeTap' ? undefined
      : taps === 0 ? 'whole' : taps === 2 ? 'crack' : replied ? 'reply' : 'knock';
    if (phase !== scene.hatch?.phase || (phase && gift !== scene.hatch?.gift)) {
      scene.hatch = phase ? { phase, gift, start: performance.now(), reduced: reduced.matches } : undefined;
    }
    scene.welcomePosition = step ? position : undefined;
    if (!step) return;
    root.dataset.step = step;
    root.classList.toggle('busy', !!timer);
    const success = !!timer && step !== 'welcomeTap' && step !== 'welcomeHi';
    root.classList.toggle('success', success);
    egg.hidden = step !== 'welcomeTap';
    egg.disabled = step !== 'welcomeTap';
    egg.setAttribute('aria-disabled', String(!!timer));
    const message = step === 'welcomeTap' ? ['welcomeTap', replied ? 'welcomeEcho' : 'welcomeTap', 'welcomeLight'][taps]
      : success ? step + 'Done' : step;
    hint.textContent = t(message);
    const orbit = step === 'welcomeOrbit';
    const explore = step === 'welcomeExplore';
    details.hidden = focus.hidden = !explore;
    if (explore) {
      const source = !music ? 'welcomeDesktop' : platform === 'macos' ? 'welcomeMac' : 'welcomeWindows';
      hint.textContent = t('welcomePlayback');
      focus.querySelector('summary')!.textContent = t('welcomeFocus');
      focus.querySelector('span')!.textContent = t('welcomeFocusHint');
      duration.textContent = t('welcomeDuration');
      details.querySelector('summary')!.textContent = t(music ? 'welcomeHow' : 'welcomeDesktopHow');
      details.querySelector('span')!.textContent =
        [t('settings'), t('interaction'), t('musicAndExperimental'), t('musicHeadphones')].join(' › ')
        + '\n' + t(source);
    }
    egg.setAttribute('aria-label', hint.textContent);
    sound.hidden = step !== 'welcomeTap';
    sound.title = t(settings().soundEnabled ? 'soundOn' : 'soundOff');
    sound.setAttribute('aria-label', sound.title);
    sound.setAttribute('aria-pressed', String(settings().soundEnabled));
    skip.textContent = t(explore ? 'welcomeFinish' : orbit ? 'welcomePass' : 'welcomeSkip');
    const index = ['welcomeDrag', 'welcomePet', 'welcomeMenu'].indexOf(step);
    const mark = success ? '✓ ' : '✦ ';
    if (explore) badge.textContent = '♫ ' + t('welcomeExplore');
    else if (orbit) badge.textContent = mark + t('welcomeAngle');
    else if (step === 'welcomeHi') badge.textContent = '✦  ♥  ✦';
    else badge.textContent = mark + (index < 0 ? taps : index + 1) + ' / 3';
    const locked = step === 'welcomeDrag' && settings().positionLocked;
    skins.hidden = !explore;
    skins.textContent = t('appearance') + ' › ' + t('skin');
    action.hidden = !!timer || !((explore && music) || step === 'welcomeMenu' || locked);
    action.textContent = t(explore ? 'musicAndExperimental' : locked ? 'unlockPosition' : 'welcomeSettings');
  }

  function show(next?: Step) {
    cancelDrag?.();
    details.open = focus.open = false;
    awaitingMenu = false;
    if (originalView) scene.setCameraOrbit(originalView, true);
    originalView = undefined;
    clearTimeout(timer);
    timer = 0;
    if (!next || next === 'welcomeTap') canvas.style.translate = '';
    if (next === 'welcomeDrag' && step === 'welcomeHi') scene.revealDesk?.(reduced.matches);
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

  // Opt-in native preview, including repeat runs, without consuming the annual claim.
  const previewGift = import.meta.env.DEV && import.meta.env.VITE_PREVIEW_DECEMBER_GIFT === '1';
  function replay() {
    clearFeedback();
    taps = 0;
    replied = false;
    const current = ++run;
    gift = previewGift;
    show('welcomeTap');
    if (previewGift) return;
    void claimDecemberGift().then(claimed => {
      if (!claimed || run !== current || !scene.hatch) return;
      gift = scene.hatch.gift = true;
    });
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
      if (!reduced.matches) scene.playFocusMotion('complete');
      after(reduced.matches ? 900 : 2050, () => show('welcomeDrag'));
    }
  };
  sound.onclick = () => void save({ soundEnabled: !settings().soundEnabled });
  skip.onclick = () => step === 'welcomeOrbit' ? show('welcomeExplore') : finish();
  duration.onclick = () => {
    finish();
    void open('focus');
  };
  skins.onclick = () => {
    finish();
    void open('appearance');
  };
  action.onclick = () => {
    if (step === 'welcomeDrag') void save({ positionLocked: false });
    else {
      const target = step === 'welcomeExplore' ? 'music' : undefined;
      finish();
      void open(target);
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

  if (completed && !previewGift) show();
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
    get practicing() { return step === 'welcomeOrbit'; },
    orbitStart(start: CameraOrbit) {
      if (step !== 'welcomeOrbit') return;
      originalView ??= start;
      return start;
    },
    rotated(start: CameraOrbit) {
      if (!originalView || timer) return;
      const now = scene.getCameraOrbit();
      const yaw = now.yaw - start.yaw;
      if (Math.hypot(Math.atan2(Math.sin(yaw), Math.cos(yaw)), now.pitch - start.pitch) < .001) return;
      if (!reduced.matches) scene.playFocusMotion('stretch-done');
      after(3000, () => show('welcomeExplore'));
    },
    menuClosed() {
      if (awaitingMenu) show(scene.supportsOrbit ? 'welcomeOrbit' : 'welcomeExplore');
    },
    menu(onCharacter: boolean, popup: (anchor?: number) => void) {
      if (!step) return popup();
      if (awaitingMenu || step !== 'welcomeMenu' || timer || !onCharacter) return;
      if (!reduced.matches) scene.playFocusMotion('complete');
      after(1100, () => {
        awaitingMenu = true;
        root.hidden = true;
        canvas.style.translate = '';
        const { x, radius } = projection;
        const center = canvas.getBoundingClientRect().left + x;
        popup(center > window.innerWidth / 2 ? 8 : center + radius + 12);
      });
    },
  };
}
