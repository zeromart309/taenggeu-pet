import './welcome.css';
import { invoke } from '@tauri-apps/api/core';
import { claimDecemberGift } from './decemberGift';
import type { CameraOrbit } from '../engine/cameraPresets';
import type { TaenggeuStage, WelcomeBounds } from '../engine/stage';
import { permissionView, type MacTarget } from './macPermissions';
import { getPermissionStatus, isTauriRuntime, requestInputPermission, type PreferencesPatch, type SettingsDestination } from '../platform/bridge';
import type { AppSettings, PermissionStatus } from '../state/types';

type Step = 'welcomeInput' | 'welcomePrivacy' | 'welcomeTap' | 'welcomeHi' | 'welcomeDrag' | 'welcomePet' | 'welcomeMenu' | 'welcomeOrbit' | 'welcomeUsage' | 'welcomeExplore';

export function mountWelcome(host: HTMLElement, scene: TaenggeuStage, settings: () => AppSettings,
  t: (key: string) => string, save: (patch: PreferencesPatch) => Promise<void>,
  open: (target?: SettingsDestination) => Promise<void>, permissions: PermissionStatus, clearFeedback: () => void,
  hidden = () => document.hidden) {
  const platform = permissions.platform;
  let pending = false;
  let requested: MacTarget | undefined;
  let permissionRevision = 0;
  let failed = false;
  const root = document.createElement('div');
  root.className = 'welcome';
  root.innerHTML = `
    <button class="parcel" type="button"></button>
    <div class="welcome-card" aria-live="polite">
      <div><strong></strong><button type="button">♫</button><button type="button"></button></div>
      <p></p><span class="permission-state" hidden></span>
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
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let projection = { x: 0, radius: 0 };
  let cancelDrag: (() => void) | undefined;
  let step: Step | undefined;
  const music = isTauriRuntime && (platform === 'macos' || platform === 'windows');
  let awaitingMenu = false;
  let settingsOpen = false;
  let opening = false;
  let resume: (() => void) | undefined;
  let usageRevision = 0;
  let usageBusy: 'read' | 'write' | undefined;
  let usageEnabled = false;
  const paused = () => settingsOpen || opening;
  let originalView: CameraOrbit | undefined;
  let gift = false;
  let run = 0;
  let taps = 0;
  let replied = false;
  let timer = 0;
  let completed = settings().onboardingCompleted;

  function cardDrag(target: EventTarget | null) {
    return isTauriRuntime && target instanceof Element && card.contains(target)
      && !target.closest('button, summary, details');
  }
  for (const event of ['pointerdown', 'pointermove', 'pointerup', 'dblclick', 'contextmenu']) {
    root.addEventListener(event, e => {
      if (event.startsWith('pointer') && cardDrag(e.target)) return;
      e.stopPropagation();
      if (event === 'contextmenu') e.preventDefault();
    });
  }

  let cardWidth = 0, cardHeight = 0;
  new ResizeObserver(() => {
    cardWidth = card.offsetWidth;
    cardHeight = card.offsetHeight;
  }).observe(card);
  let lastLeft = NaN, lastTop = NaN;
  let lastScale = 1, lastShift = 0;
  function position(body: WelcomeBounds, desk: WelcomeBounds | undefined, width: number, height: number) {
    if (root.hidden) return;
    const [dx, dy] = scene.getDomElement().style.translate.split(' ').map(parseFloat);
    const x = (body.left + body.right) / 2 + (dx || 0);
    const y = (body.top + body.bottom) / 2 + (dy || 0);
    const w = cardWidth || card.offsetWidth, h = cardHeight || card.offsetHeight;
    const margin = 6, gap = 10;
    const top = Math.min(body.top, desk?.top ?? Infinity) + (dy || 0);
    const bottom = Math.max(body.bottom, desk?.bottom ?? -Infinity) + (dy || 0);
    // Below the opening lid, then above the revealed desk. Reserve a strip only
    // when the full projection and card cannot coexist at the current zoom.
    const below = !!scene.hatch;
    const room = height - h - gap - 2 * margin;
    let scale = Math.min(1, Math.max(1, room) / Math.max(1, bottom - top));
    const min = margin + (below ? 0 : h + gap);
    const max = height - margin - (below ? h + gap : 0);
    let shift = Math.max(min - top * scale, Math.min(0, max - bottom * scale));
    // Do not continually resize a tightly fitted canvas as the egg breathes.
    if (Math.abs(lastScale - scale) * height + Math.abs(lastShift - shift) < 3) {
      scale = lastScale;
      shift = lastShift;
    }
    lastScale = scale;
    lastShift = shift;
    const center = width / 2 + (x - width / 2) * scale;
    scene.getDomElement().style.transformOrigin = 'center top';
    scene.getDomElement().style.transform = `translateY(${shift + (dy || 0) * (scale - 1)}px) scale(${scale})`;
    projection = { x: center - (dx || 0), radius: (body.right - body.left) * scale / 2 };
    const left = Math.max(margin, Math.min(width - w - margin, center - w / 2));
    const desired = below ? bottom * scale + shift + gap : top * scale + shift - gap - h;
    const target = Math.max(margin, Math.min(height - margin - h, desired));
    // Ignore breathing and one-pixel rounding changes, keeping a clearance buffer.
    if (!Number.isFinite(lastLeft) || Math.abs(left - lastLeft) >= 4 || lastLeft + w > width - margin) lastLeft = Math.round(left);
    if (!Number.isFinite(lastTop) || Math.abs(target - lastTop) >= 4 || lastTop + h > height - margin) lastTop = Math.round(target);
    card.style.left = lastLeft + 'px';
    card.style.top = lastTop + 'px';
    if (egg.hidden) return;
    egg.style.width = (body.right - body.left) * scale + 'px';
    egg.style.height = (body.bottom - body.top) * scale + 'px';
    egg.style.left = center + 'px';
    egg.style.top = y * scale + shift + 'px';
  }

  function render() {
    root.hidden = !step || awaitingMenu || paused() || (step === 'welcomeUsage' && usageBusy === 'read');
    const phase = step === 'welcomeHi' ? 'open' : step !== 'welcomeTap' ? undefined
      : taps === 0 ? 'whole' : taps === 2 ? 'crack' : replied ? 'reply' : 'knock';
    if (phase !== scene.hatch?.phase || (phase && gift !== scene.hatch?.gift)) {
      scene.hatch = phase ? { phase, gift, start: performance.now(), reduced: reduced.matches } : undefined;
    }
    scene.welcomePosition = root.hidden ? undefined : position;
    if (!step) {
      scene.getDomElement().style.transform = scene.getDomElement().style.transformOrigin = '';
      return;
    }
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
    const state = card.querySelector<HTMLElement>('.permission-state')!;
    const target = permissionTarget();
    state.hidden = !target && !failed;
    state.textContent = failed ? t('actionError') : '';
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
    action.disabled = false;
    skip.disabled = false;
    if (step === 'welcomeUsage') {
      badge.textContent = t('usageTitle');
      skip.textContent = t(usageEnabled ? 'welcomeNext' : 'usageLater');
      action.hidden = usageEnabled;
      action.disabled = skip.disabled = !!usageBusy;
      action.textContent = t('usageStart');
      state.hidden = !failed && !usageEnabled;
      state.textContent = state.hidden ? '' : t(failed ? 'usageError' : 'usageStarted');
      return;
    }
    if (target) {
      const view = permissionView(permissions, target, settings().globalInputEnabled);
      badge.textContent = t(view.label);
      const active = effective(target);
      const unknown = !known(target);
      state.textContent = t(failed ? 'permissionOpenError' : unknown ? 'welcomeUnknown'
        : view.message === 'permissionRetry' ? 'welcomeRetry' : view.message);
      skip.textContent = t(active ? 'welcomeNext' : 'welcomeLater');
      action.hidden = permissions.bundled === false || active;
      action.disabled = pending;
      action.textContent = t(unknown || view.allowed ? 'welcomeCheck' : view.button);
      return;
    }
    action.textContent = t(explore ? 'musicAndExperimental' : locked ? 'unlockPosition' : 'welcomeSettings');
  }

  function show(next?: Step) {
    requested = undefined;
    pending = false;
    permissionRevision++;
    cancelDrag?.();
    details.open = focus.open = false;
    awaitingMenu = false;
    resume = undefined;
    usageRevision++;
    if (originalView) scene.setCameraOrbit(originalView, true);
    originalView = undefined;
    clearTimeout(timer);
    timer = 0;
    if (!next || next === 'welcomeTap') scene.getDomElement().style.translate = '';
    if (next === 'welcomeDrag' && step === 'welcomeHi') scene.revealDesk?.(reduced.matches);
    failed = false;
    card.scrollTop = 0;
    step = next;
    render();
  }

  function after(delay: number, callback: () => void) {
    timer = window.setTimeout(() => {
      if (paused()) {
        resume = () => { timer = 0; callback(); };
        return;
      }
      timer = 0;
      callback();
    }, delay);
    render();
  }

  // Opt-in native preview, including repeat runs, without consuming the annual claim.
  const previewGift = import.meta.env.DEV && import.meta.env.VITE_PREVIEW_DECEMBER_GIFT === '1';
  let giftPending = false;
  function tryGift() {
    if (!giftPending || paused() || hidden() || !scene.hatch) return;
    giftPending = false;
    const current = run;
    void claimDecemberGift(new Date(), () => {
      if (run !== current || !scene.hatch) return false;
      giftPending = paused() || hidden();
      return !giftPending;
    }).then(claimed => {
      if (!claimed || run !== current || !scene.hatch) return;
      gift = true;
      // Use the setter to wake an idle renderer after a slow IndexedDB open.
      scene.hatch = { ...scene.hatch, gift };
    });
  }

  function replay() {
    clearFeedback();
    taps = 0;
    replied = false;
    ++run;
    gift = previewGift;
    giftPending = !previewGift;
    show('welcomeTap');
    tryGift();
  }

  function finish() {
    show();
    void save({ onboardingCompleted: true });
  }

  function knock() {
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
  }
  // The button remains keyboard-accessible. Pointer taps use the actual shell raycast.
  egg.onclick = () => knock();
  sound.onclick = () => void save({ soundEnabled: !settings().soundEnabled });
  function permissionTarget(): MacTarget | undefined {
    if (step === 'welcomeInput') return 'input_monitoring';
    if (step === 'welcomePrivacy') return 'accessibility';
  }

  function known(target: MacTarget) {
    return permissions.bundled !== undefined && typeof (target === 'input_monitoring'
      ? permissions.ready : permissions.accessibility) === 'boolean';
  }

  function effective(target: MacTarget) {
    // Native ready includes AX listening rights. A pending hook may still need a restart.
    return permissions.bundled === true && (target === 'input_monitoring'
      ? permissions.ready === true && permissions.hookActive === true
      : permissions.accessibility === true);
  }

  function refreshPermissions(status: PermissionStatus) {
    permissions = status;
    const target = permissionTarget();
    if (!target) return;
    if (requested === target && effective(target)) {
      if (target === 'input_monitoring') nextInteraction(true);
      else show('welcomeMenu');
    } else render();
  }

  function nextInteraction(inputDone = false) {
    if (isTauriRuntime && platform === 'macos') {
      if (!inputDone && settings().globalInputEnabled && !effective('input_monitoring')) return show('welcomeInput');
      if (settings().privacyPasswordGuard && !effective('accessibility')) return show('welcomePrivacy');
    }
    show('welcomeMenu');
  }

  async function checkUsage(enable: boolean) {
    const revision = ++usageRevision;
    usageBusy = enable ? 'write' : 'read';
    failed = false;
    render();
    try {
      const enabled = await invoke<boolean>('welcome_usage', { enable });
      if (revision !== usageRevision) return;
      if (enabled && !enable) return show('welcomeExplore');
      usageEnabled = enabled;
      failed = enable && !enabled;
    } catch {
      if (revision === usageRevision) failed = true;
    } finally {
      if (revision === usageRevision) {
        usageBusy = undefined;
        render();
      }
    }
  }

  function offerUsage() {
    if (!isTauriRuntime) return show('welcomeExplore');
    usageEnabled = false;
    usageBusy = 'read';
    show('welcomeUsage');
    void checkUsage(false);
  }

  function afterMenu() {
    if (scene.supportsOrbit) show('welcomeOrbit');
    else offerUsage();
  }

  function syncPause() {
    if (paused()) return render();
    tryGift();
    const next = resume;
    resume = undefined;
    if (next) next();
    else if (step === 'welcomeUsage') void checkUsage(false);
    else render();
  }

  async function visitSettings(target?: SettingsDestination, fromCard = false) {
    if (opening) return;
    const lesson = step === 'welcomeMenu' && (awaitingMenu || fromCard);
    opening = true;
    if (step === 'welcomeMenu' || step === 'welcomeExplore') failed = false;
    const current = run;
    render();
    try {
      await open(target);
      if (lesson && current === run && step === 'welcomeMenu') resume = afterMenu;
    } catch (error) {
      if (lesson && current === run && step === 'welcomeMenu') show('welcomeMenu');
      if (current === run && (step === 'welcomeMenu' || step === 'welcomeExplore')) failed = true;
      throw error;
    } finally {
      opening = false;
      syncPause();
    }
  }

  skip.onclick = () => {
    if (step === 'welcomeInput') nextInteraction(true);
    else if (step === 'welcomePrivacy') show('welcomeMenu');
    else if (step === 'welcomeOrbit') offerUsage();
    else if (step === 'welcomeUsage') show('welcomeExplore');
    else finish();
  };
  duration.onclick = () => {
    void visitSettings('focus').catch(console.error);
  };
  skins.onclick = () => {
    void visitSettings('appearance').catch(console.error);
  };
  action.onclick = async () => {
    const target = permissionTarget();
    if (target) {
      if (pending) return;
      pending = true;
      failed = false;
      render();
      requested = target;
      const revision = ++permissionRevision;
      try {
        const checkOnly = !known(target) || permissionView(permissions, target, settings().globalInputEnabled).allowed;
        const status = await (checkOnly ? getPermissionStatus() : requestInputPermission(target));
        if (revision === permissionRevision) refreshPermissions(status);
      } catch {
        if (revision === permissionRevision) {
          failed = true;
          requested = undefined;
        }
      } finally {
        if (revision === permissionRevision) {
          pending = false;
          render();
        }
      }
      return;
    }
    if (step === 'welcomeDrag') void save({ positionLocked: false });
    else if (step === 'welcomeUsage') await checkUsage(true);
    else await visitSettings(step === 'welcomeExplore' ? 'music' : undefined, true).catch(console.error);
  };
  scene.onHeadStroke = () => {
    if (!paused() && step === 'welcomePet' && !timer) after(1050, () => nextInteraction());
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
  if (!isTauriRuntime) host.addEventListener('pointerdown', event => {
    const canvas = scene.getDomElement();
    if (event.target !== canvas) return;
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
      scene.getDomElement().style.translate = `${dx}px ${dy}px`;
    }
    function end(e: PointerEvent) {
      if (e.pointerId !== event.pointerId) return;
      cancelDrag?.();
      if (e.type === 'pointerup' && distance > 5) moved();
      else scene.getDomElement().style.translate = '';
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

  if (previewGift) replay();
  else if (completed || settings().onboardingShown) show();
  else {
    replay();
    void save({ onboardingShown: true });
  }
  return {
    replay,
    tryGift,
    refreshPermissions,
    sync() {
      const previous = completed;
      completed = settings().onboardingCompleted;
      if (previous && !completed) replay();
      else if (!previous && completed) show();
      else if (step === 'welcomeInput' && !settings().globalInputEnabled) nextInteraction(true);
      else if (step === 'welcomePrivacy' && !settings().privacyPasswordGuard) show('welcomeMenu');
      else render();
    },
    cardDrag,
    beginGesture() {
      const current = run, initial = step, ready = !timer && !paused();
      return (dragged: boolean, event?: PointerEvent) => {
        if (current !== run || initial !== step || !ready || timer || paused()) return;
        if (dragged) moved();
        else if (initial === 'welcomeTap') knock();
        else if (!scene.hatch && event) scene.triggerDirectPet(event);
      };
    },
    get active() { return !!step; },
    get practicing() { return !paused() && step === 'welcomeOrbit'; },
    orbitStart(start: CameraOrbit) {
      if (paused() || step !== 'welcomeOrbit') return;
      originalView ??= start;
      return start;
    },
    rotated(start: CameraOrbit) {
      if (!originalView || timer) return;
      const now = scene.getCameraOrbit();
      const yaw = now.yaw - start.yaw;
      if (Math.hypot(Math.atan2(Math.sin(yaw), Math.cos(yaw)), now.pitch - start.pitch) < .001) return;
      if (!reduced.matches) scene.playFocusMotion('stretch-done');
      after(3000, offerUsage);
    },
    visitSettings,
    settingsVisibility(visible: boolean) {
      if (visible === settingsOpen) return;
      settingsOpen = visible;
      syncPause();
    },
    menuClosed(success = true) {
      if (!awaitingMenu) return;
      if (!success) return show('welcomeMenu');
      if (paused()) resume = afterMenu;
      else afterMenu();
    },
    menu(onCharacter: boolean, popup: (anchor?: number) => void) {
      if (!step) return popup();
      if (awaitingMenu || paused()) return;
      if (step !== 'welcomeMenu' || timer || !onCharacter) return popup();
      if (!reduced.matches) scene.playFocusMotion('complete');
      after(1100, () => {
        awaitingMenu = true;
        root.hidden = true;
        scene.welcomePosition = undefined;
        scene.getDomElement().style.translate = '';
        const { x, radius } = projection;
        const center = host.getBoundingClientRect().left + x;
        popup(center > window.innerWidth / 2 ? 8 : center + radius + 12);
      });
    },
  };
}
