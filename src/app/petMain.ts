import { readRewards } from '../platform/rewardPreview';
import { CURSOR_AVAILABLE } from '../cursor/catalog';
import { rememberSkin } from './recentSkins';
import { mountPetHit } from './petHit';
import { mountAchievementFx } from './achievementFx';
import { actionLabel, mountFocusPet } from './focusPet';
import { actions as focusActions } from '../state/focus';
import { copy } from './focusCopy';
import type { AudioBeat } from '../state/petStateMachine';
import { keepPausedSticker, parseTrack, pauseHoldMs, trackSubtitle, type Track } from '../state/music';
import '../style.css';
import { getVersion } from '@tauri-apps/api/app';
import { applyTranslations, normalizeLanguagePreference, resolveLanguage, type Language } from '../i18n';
import { createDesktopTranslator } from '../i18n/desktop';
import { observeInstalledVersion, pendingInstalledNotes } from './updateNotes';
import { invoke, type Resource } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { LogicalPosition } from '@tauri-apps/api/dpi';
import type { CheckMenuItem, Menu, MenuItem } from '@tauri-apps/api/menu';
import { bakeCursorPack, buildCursorPackSignature } from '../cursor/baker';
import { createStage } from '../engine/createStage';
import { mountPetResize, sizePresets } from './petResize';
import { mountWelcome } from './welcome';
import { CAMERA_PRESETS, MiddleOrbitGesture, normalizeCameraPreset, type CameraOrbit } from '../engine/cameraPresets';
import { initDragDebug, logDragDebug } from './dragDebug';
import {
  applyBuiltinPreset,
  applyBakedCursorPack,
  recordCursorFrontendFailure,
  getPermissionStatus,
  getCachedUpdateInfo,
  subscribeUpdateProgress,
  type UpdateInfo,
  getWindowsElevationStatus,
  getSettings,
  isTauriRuntime,
  openSettings,
  saveWindowPosition,
  startWindowDrag,
  subscribeRuntimeEvents,
  updatePreferences,
  type PreferencesPatch,
} from '../platform/bridge';
import { BUILTIN_PARTS, BUILTIN_PRESETS, lockedPresetPart, wearAccess } from '../workshop/catalog';
import type {
  AppSettings,
  CameraPresetId,
  PermissionStatus,
  PetAnimationState,
  PostureId,
  PowerSavePayload,
} from '../state/types';

function bubbleColor(settings: AppSettings): string {
  for (const partId of [settings.slots.shell, settings.slots.headwear, settings.slots.bodyFinish]) {
    if (!partId) continue;
    const part = BUILTIN_PARTS.find((entry) => entry.partId === partId);
    const channel = part?.tintChannels?.[0];
    const hex = channel
      ? settings.tints[partId]?.[channel.id] ?? channel.defaultHex
      : Object.values(settings.tints[partId] ?? {})[0] ?? part?.previewHex;
    if (hex && /^#[0-9a-f]{6}$/i.test(hex)) return hex;
  }
  return '#f5e2a8';
}

function bubbleTextColor(hex: string): string {
  const channels = [1, 3, 5].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  const luminance = .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
  return luminance > .179 ? '#000' : '#fff';
}

const POSTURE_CYCLE: PostureId[] = ['standing', 'sitting', 'auto'];

function nextPosture(cur: PostureId | undefined): PostureId {
  const idx = POSTURE_CYCLE.indexOf(cur ?? 'standing');
  return POSTURE_CYCLE[(idx + 1) % POSTURE_CYCLE.length];
}

async function bootstrap(): Promise<void> {
  initDragDebug();
  if (isTauriRuntime) {
    void listen<Record<string, unknown>>('portable-options', async ({payload}) => {
      const {restoreLocal} = await import('./portablePreferences');
      restoreLocal(payload, true);
    });
    void getVersion().then((version) => {
      observeInstalledVersion(version);
      if (pendingInstalledNotes(version, null)) return openSettings();
    }).catch(console.error);
  }
  const stageHost = document.getElementById('pet-stage-host') as HTMLDivElement;

  const statusBadge = document.getElementById('status-badge') as HTMLDivElement;
  const menu = document.getElementById('context-menu') as HTMLDivElement;
  const actionError = document.getElementById('action-error')!;
  const soundButtons = document.querySelectorAll<HTMLButtonElement>('[data-pet-sound]');
  const clickThroughButton = menu.querySelector<HTMLButtonElement>('[data-action="toggle-click-through"]')!;
  if (!isTauriRuntime) clickThroughButton.hidden = true;
  // Browsers can promote a pointer-focused, full-window host to :focus-visible
  // on ordinary typing. Keep the real focus target for keyboard navigation.
  window.addEventListener('pointerdown', () => stageHost.classList.add('suppress-stage-ring'), true);
  window.addEventListener('keydown', e => {
    if (e.key === 'Tab' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      stageHost.classList.remove('suppress-stage-ring');
    } else if (e.target === stageHost && (e.isComposing || e.key.length === 1)) {
      stageHost.classList.add('suppress-stage-ring');
    }
  }, true);

  const presetGroup = document.getElementById('context-presets')!;
  for (const { presetId } of BUILTIN_PRESETS) {
    const button = document.createElement('button');
    button.className = 'menu-item';
    button.type = 'button';
    button.dataset.presetId = presetId;
    button.dataset.i18n = presetId;
    presetGroup.append(button);
  }
  const cameraGroup = document.getElementById('context-camera')!;
  for (const { id, label } of CAMERA_PRESETS) {
    const button = document.createElement('button');
    button.className = 'menu-item';
    button.type = 'button';
    button.dataset.cameraPreset = id;
    button.dataset.i18n = label;
    cameraGroup.append(button);
  }
  const focusButtons = focusActions.map(action => {
    const button = document.createElement('button');
    button.className = 'menu-item';
    button.onclick = () => {
      closeMenu(true);
      focus.command(action);
    };
    return button;
  });
  menu.append(...focusButtons);
  const menuItems = [...menu.querySelectorAll<HTMLButtonElement>('button:not([hidden])')];
  for (const button of menuItems) {
    button.setAttribute('role', button.dataset.cameraPreset
      ? 'menuitemradio'
      : button.hasAttribute('data-pet-sound') ? 'menuitemcheckbox' : 'menuitem');
    button.tabIndex = -1;
  }
  let language = resolveLanguage('system');
  let translate = createDesktopTranslator(language);
  const applyLocale = () => {
    document.documentElement.lang = language;
    applyTranslations(document, translate);
    focusButtons.forEach((button, i) => {
      button.textContent = copy[language].focus + ' · ' + actionLabel(language, focusActions[i]);
    });
    if (!actionError.hidden) actionError.textContent = translate('actionError');
  };
  applyLocale();

  const runAction = async (action: () => Promise<void>) => {
    actionError.hidden = true;
    try {
      await action();
    } catch (error) {
      console.error(error);
      actionError.textContent = translate('actionError');
      actionError.hidden = false;
    }
  };

  let settings = await getSettings();
  rememberSkin(settings.activePreset);
  const feedback = document.createElement('div');
  feedback.className = 'pet-input-feedback';
  feedback.setAttribute('aria-hidden', 'true');
  stageHost.append(feedback);
  type FeedbackKind = 'key' | 'mouse' | 'wheel';
  const clearFeedback = (kind?: FeedbackKind) => {
    if (kind) feedback.querySelectorAll(`[data-kind="${kind}"]`).forEach((el) => el.remove());
    else feedback.replaceChildren();
  };
  const MODIFIER_VKS = new Set([16, 17, 18, 91, 92, 160, 161, 162, 163, 164, 165]);
  const hasAnyVk = (vks: number[]) => vks.some((vk) => pressedVks.has(vk));
  const formatChordPrefix = (macOS: boolean): { prefix: string; isChord: boolean } => {
    const parts: string[] = [];
    if (hasAnyVk([17, 162, 163])) parts.push('Ctrl');
    if (hasAnyVk([18, 164, 165])) parts.push(macOS ? '⌥' : 'Alt');
    if (hasAnyVk([16, 160, 161])) parts.push(macOS ? '⇧' : 'Shift');
    if (hasAnyVk([91, 92])) parts.push(macOS ? '⌘' : 'Win');
    if (parts.length === 0) return { prefix: '', isChord: false };
    return {
      prefix: macOS ? parts.join('') : `${parts.join('+')}+`,
      isChord: true,
    };
  };
  const localizeKeyLabel = (raw: string): string => {
    switch (raw) {
      case 'Space': return translate('keySpace');
      case 'Enter': return translate('keyEnter');
      case 'Backspace': return translate('keyBackspace');
      case 'Del': return translate('keyDelete');
      default: return raw;
    }
  };
  const MAX_KEY_BUBBLES = 5;
  const MAX_MOUSE_BUBBLES = 3;
  const COMBO_WINDOW_MS: Record<FeedbackKind, number> = {
    key: 380,
    mouse: 450,
    wheel: 520,
  };
  let keyBurstIndex = 0;
  let mouseBurstIndex = 0;
  const restartBubbleAnimation = (bubble: HTMLElement) => {
    bubble.style.animation = 'none';
    void bubble.offsetWidth;
    bubble.style.animation = '';
  };
  const formatComboText = (baseLabel: string, count: number): string => {
    if (count <= 1) return baseLabel;
    return `${baseLabel} ×${count > 99 ? '99+' : count}`;
  };
  const showFeedback = (
    kind: FeedbackKind,
    label: string,
    options?: { vk?: number; comboKey?: string; isChord?: boolean },
  ) => {
    if (scene.hatch) return;
    const now = performance.now();
    const comboKey = options?.comboKey ?? `${kind}:${label}`;

    if (kind === 'wheel') {
      const existingWheel = feedback.querySelector<HTMLElement>('[data-kind="wheel"]');
      if (existingWheel && existingWheel.dataset.comboKey === comboKey) {
        const anchor = scene.getFeedbackAnchor({ kind: 'mouse' });
        existingWheel.style.left = `${anchor.x * 100}%`;
        existingWheel.style.top = `${anchor.y * 100}%`;
        existingWheel.dataset.lastAt = String(now);
        restartBubbleAnimation(existingWheel);
        return;
      }
      clearFeedback('wheel');
    } else {
      const candidates = feedback.querySelectorAll<HTMLElement>(`[data-kind="${kind}"]`);
      const last = candidates[candidates.length - 1];
      const lastAt = Number(last?.dataset.lastAt ?? 0);
      if (last && last.dataset.comboKey === comboKey && now - lastAt <= COMBO_WINDOW_MS[kind]) {
        const nextCount = Number(last.dataset.count ?? 1) + 1;
        last.dataset.count = String(nextCount);
        last.dataset.lastAt = String(now);
        last.textContent = formatComboText(label, nextCount);
        restartBubbleAnimation(last);
        return;
      }
      const maxCount = kind === 'key' ? MAX_KEY_BUBBLES : MAX_MOUSE_BUBBLES;
      if (candidates.length >= maxCount) {
        for (let i = 0; i <= candidates.length - maxCount; i++) {
          candidates[i]?.remove();
        }
      }
    }

    const target = kind === 'mouse' || kind === 'wheel'
      ? { kind: 'mouse' as const }
      : options?.vk !== undefined
        ? { kind: 'key' as const, vk: options.vk }
        : undefined;
    const anchor = scene.getFeedbackAnchor(target);
    const bubble = document.createElement('span');
    bubble.dataset.kind = kind;
    bubble.dataset.comboKey = comboKey;
    bubble.dataset.count = '1';
    bubble.dataset.lastAt = String(now);
    if (options?.isChord) bubble.dataset.chord = 'true';
    const burstIndex = kind === 'key' ? keyBurstIndex++ : mouseBurstIndex++;
    // Subtle alternating horizontal drift keeps rapid bursts readable in a stream.
    const drift = kind === 'wheel' ? 0 : ((burstIndex % 5) - 2) * (kind === 'key' ? 4 : 7);
    bubble.style.left = `${anchor.x * 100}%`;
    bubble.style.top = `${anchor.y * 100}%`;
    bubble.style.setProperty('--drift-x', `${drift}px`);
    bubble.style.zIndex = String(10 + (burstIndex % 100));
    bubble.textContent = label;
    bubble.addEventListener('animationend', () => bubble.remove(), { once: true });
    feedback.append(bubble);
  };
  let cursorSignature = '';
  let cursorRevision = 0;
  const syncCursor = async (next: AppSettings) => {
    if (!isTauriRuntime) return;
    if (!CURSOR_AVAILABLE || !next.cursorEnabled) {
      cursorSignature = '';
      cursorRevision++;
      return;
    }
    const signature = buildCursorPackSignature(next);
    if (signature === cursorSignature) return;
    cursorSignature = signature;
    const revision = ++cursorRevision;
    let failureStage: Parameters<typeof recordCursorFrontendFailure>[0] = 'platform';
    try {
      const permission = await getPermissionStatus();
      if (revision !== cursorRevision) return;
      failureStage = 'bake';
      const pack = await bakeCursorPack(next, permission.platform === 'macos' ? 'companion' : 'windows');
      failureStage = 'apply';
      if (revision === cursorRevision) await applyBakedCursorPack(pack);
    } catch (error) {
      if (revision !== cursorRevision) return;
      cursorSignature = '';
      void recordCursorFrontendFailure(failureStage).catch(console.error);
      throw error;
    }
  };
  const syncStageHost = () => {
    const nextLanguage = resolveLanguage(settings.language);
    if (nextLanguage !== language) {
      language = nextLanguage;
      translate = createDesktopTranslator(language);
      applyLocale();
    }
    const hex = bubbleColor(settings);
    stageHost.style.setProperty('--welcome-accent', hex);
    document.documentElement.style.setProperty('--feedback-bg', hex);
    document.documentElement.style.setProperty('--feedback-ink', bubbleTextColor(hex));
    if (!settings.showKeyBubbles) clearFeedback('key');
    if (!settings.showMouseClickHints) clearFeedback('mouse');
    if (!settings.showMouseWheelHints) clearFeedback('wheel');
    if (!settings.globalInputEnabled) clearFeedback();
    stageHost.classList.toggle('position-locked', settings.positionLocked);
    stageHost.style.opacity = String(settings.opacity);
    document.documentElement.dataset.theme = settings.theme;
    clickThroughButton.textContent = translate(settings.clickThrough ? 'disableClickThrough' : 'enableClickThrough');
    for (const button of soundButtons) {
      const menuToggle = menu.contains(button);
      button.setAttribute(menuToggle ? 'aria-checked' : 'aria-pressed', String(settings.soundEnabled));
      button.textContent = translate(settings.soundEnabled ? 'soundOn' : 'soundOff');
    }
  };
  syncStageHost();
  const pressedVks = new Set<number>();
  let privacyActive = false;
  let powerSaveActive = false;
  let forcedPreview: PetAnimationState | null = null;
  let refreshNativeMenu = () => {};
  let manuallyHidden = false;
  let collected = wearAccess([]);
  let nativeHidden = isTauriRuntime;
  let privacyRevision = 0, powerRevision = 0;
  const hidden = () => nativeHidden || document.hidden;
  const quiet = () => nativeHidden || privacyActive || powerSaveActive || forcedPreview === 'privacy' || document.hidden;
  const muted = async () => isTauriRuntime && invoke<boolean>('reminders_muted');
  const scene = await createStage(stageHost, { orbit: !isTauriRuntime, soundPreferences: true });
  scene.setPaused(hidden());
  // Keep the first native frame gated until visibility and privacy are known.
  if (!settings.onboardingShown && !settings.onboardingCompleted) {
    scene.hatch = { phase: 'whole', gift: false, start: performance.now(), reduced: matchMedia('(prefers-reduced-motion: reduce)').matches };
  }
  scene.setStrokingEnabled(true);
  await scene.applySettings(settings);
  if (settings.customCameraOrbit) scene.setCameraOrbit(settings.customCameraOrbit, true);
  const focus = mountFocusPet(stageHost, scene, () => language, quiet, muted,
    () => { if (isTauriRuntime) void invoke('complete_focus').catch(console.error); });
  const fx = mountAchievementFx(stageHost, key => translate(key), quiet,
    async () => focus.status() !== 'off' || await muted(),
    (motion, special) => scene.celebrateAchievement(motion, settings.soundEnabled, special), (destination) => {
      if (import.meta.env.DEV && !isTauriRuntime) {
        window.open('/settings.html?rewardDemo&allSets&destination=' + encodeURIComponent(destination), '_blank', 'noopener');
        return;
      }
      localStorage.setItem('taenggeu.albumDestination', destination);
      localStorage.setItem('taenggeu.openAchievements', String(Date.now()));
      void runAction(openSettings);
    });
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('albumPreview')) {
    window.addEventListener('storage', event => {
      if (event.key === 'taenggeu.albumPreview' && event.newValue) {
        fx.enqueue(...JSON.parse(event.newValue).ids);
      }
    });
  }
  let rewardsTimer: number | undefined;
  let syncRewards = () => {};
  if (isTauriRuntime) {
    let pending = false;
    const checkAchievements = async () => {
      if (pending) return;
      pending = true;
      try {
        const [, collectedIds, member] = await readRewards();
        if (collected.signedIn !== member || collected.size !== collectedIds.length || collectedIds.some(id => !collected.has(id))) {
          collected = wearAccess(collectedIds, member);
          refreshNativeMenu();
          localStorage.setItem('taenggeu.collectionChanged', String(Date.now()));
        }
        if (!quiet() && focus.status() === 'off') {
          const earned = await invoke<string[]>('take_celebrations');
          if (earned.length) fx.enqueue(...earned);
        }
      } catch (error) {
        console.error(error);
      } finally {
        pending = false;
      }
    };
    void listen('wear-access-changed', () => void checkAchievements());
    syncRewards = () => {
      clearInterval(rewardsTimer);
      if (hidden()) return;
      void checkAchievements();
      rewardsTimer = window.setInterval(checkAchievements, 2000);
    };
  }

  let track: Track | null = null;
  const bubble = document.createElement('div');
  bubble.className = 'now-playing';
  bubble.hidden = true;
  const title = document.createElement('span');
  const artist = document.createElement('small');
  const controls = document.createElement('div');
  controls.className = 'music-controls';
  let paused: { track: Track; at: number } | null = null;
  let pauseTimer: number | undefined;
  function checkPauseExpiry() {
    if (!paused) return;
    const remaining = pauseHoldMs - (performance.now() - paused.at);
    if (remaining > 0) pauseTimer = window.setTimeout(checkPauseExpiry, Math.ceil(remaining));
    else refreshMusic();
  }
  let busy = false;
  const buttons = (['previous', 'toggle', 'next'] as const).map(action => {
    const button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', () => void runAction(async () => {
      if (busy || bubble.hidden) return;
      busy = true;
      const playing = track;
      if (action === 'toggle' && playing) {
        paused = { track: playing, at: performance.now() };
        track = null;
        window.clearTimeout(pauseTimer);
        pauseTimer = window.setTimeout(checkPauseExpiry, pauseHoldMs);
        refreshMusic();
      }
      try {
        if (isTauriRuntime) await invoke('control_media', { action });
        else if (action === 'toggle' && !playing) {
          track = paused?.track ?? null;
          refreshMusic();
        }
      } catch (error) {
        if (paused?.track === playing) {
          track = playing;
          refreshMusic();
        }
        throw error;
      } finally {
        busy = false;
      }
    }));
    controls.append(button);
    return button;
  });
  for (const event of ['pointerdown', 'pointerup', 'click', 'dblclick']) {
    bubble.addEventListener(event, e => e.stopPropagation());
  }
  bubble.append(title, artist, controls);
  stageHost.append(bubble);

  // The preview stage can be centered or scaled independently of the viewport.
  let stageWidth = 0, stageHeight = 0;
  let lastRoom = -Infinity, lastTop = -Infinity;
  function updateMusicBounds() {
    const bounds = stageHost.getBoundingClientRect();
    stageWidth = bounds.width;
    stageHeight = bounds.height;
    bubble.style.setProperty('--stage-right', `${bounds.right}px`);
  }
  new ResizeObserver(updateMusicBounds).observe(stageHost);
  window.addEventListener('resize', updateMusicBounds);

  let anchorTimer: number | undefined;
  function positionMusic() {
    // Keep the hover target still while reading the expanded sticker.
    if (bubble.classList.contains('expanded')) return;
    const { x, y } = scene.getMusicAnchor();
    // Start the rounded end just left of the crown, leaving 8px at the window edge.
    const room = Math.round(stageWidth * (1 - x) - 2);
    const top = Math.max(7, Math.round(y * stageHeight) - 36);
    if (room !== lastRoom) {
      lastRoom = room;
      stageHost.style.setProperty('--sticker-room', `${room}px`);
    }
    if (top !== lastTop) {
      lastTop = top;
      stageHost.style.setProperty('--sticker-top', `${top}px`);
      // The expanded timer needs 63px plus its gap and the window inset.
      stageHost.classList.toggle('timer-below', top < 79);
    }
  }
  function refreshMusic() {
    const headphones = settings.musicHeadphones || (import.meta.env.DEV && !isTauriRuntime);
    const allowed = (headphones || settings.audioBeat) && !privacyActive && !powerSaveActive
      && forcedPreview !== 'privacy' && forcedPreview !== 'sleep';
    const active = allowed ? track : null;
    if (paused && (!allowed || active || !keepPausedSticker(paused.at, performance.now(), bubble.classList.contains('expanded')))) {
      paused = null;
      window.clearTimeout(pauseTimer);
    }
    const displayed = active ?? paused?.track;
    scene.setMusicPlaying(!!active, !!active?.isTaeyeon, headphones);
    if (!settings.audioBeat) scene.setAudioBeat(null);
    title.textContent = displayed?.title || displayed?.artist || '';
    artist.textContent = displayed?.title && displayed.artist.trim() ? `\u00a0· ${displayed.artist.trim()}` : '';
    bubble.title = displayed ? [title.textContent, trackSubtitle(displayed)].filter(Boolean).join(' · ') : '';
    bubble.dataset.preset = settings.activePreset;
    bubble.hidden = !title.textContent;
    focus.setMusicVisible(!bubble.hidden);
    bubble.classList.toggle('stars', !!displayed?.isTaeyeon);
    const labels = ['mediaPrevious', paused ? 'mediaPlay' : 'mediaPause', 'mediaNext'] as const;
    buttons.forEach((button, i) => {
      button.textContent = ['⏮︎', paused ? '▶︎' : '⏸︎', '⏭︎'][i];
      button.title = translate(labels[i]);
      button.setAttribute('aria-label', button.title);
    });
    if (bubble.hidden || hidden()) {
      bubble.classList.remove('expanded');
      window.clearInterval(anchorTimer);
      anchorTimer = undefined;
    } else if (anchorTimer === undefined) {
      positionMusic();
      anchorTimer = window.setInterval(positionMusic, 100);
    }
  }
  bubble.addEventListener('pointerenter', () => {
    updateMusicBounds();
    bubble.classList.add('expanded');
  });
  bubble.addEventListener('pointerleave', () => {
    bubble.classList.remove('expanded');
    if (paused) refreshMusic();
  });

  let currentPerms = await getPermissionStatus().catch((error): PermissionStatus => {
    if (!isTauriRuntime || !navigator.userAgent.includes('Macintosh')) throw error;
    // Missing bundle status keeps the welcome action read-only until probing succeeds.
    return { platform: 'macos', inputMonitoring: false, accessibility: false, ready: false };
  });
  if (currentPerms.platform === 'macos') {
    window.addEventListener('focus', () => void runAction(async () => {
      currentPerms = await getPermissionStatus();
      welcome.refreshPermissions(currentPerms);
    }));
  }

  const applyPresetById = async (presetId: string) => {
    const preset = BUILTIN_PRESETS.find((p) => p.presetId === presetId) ?? BUILTIN_PRESETS[0];
    if (lockedPresetPart(preset, collected, isTauriRuntime)) return;
    const revision = eventRevision;
    const next = await applyBuiltinPreset(preset);
    if (revision === eventRevision) await applySettings(next);
  };

  let resize: ReturnType<typeof mountPetResize> | undefined;
  const syncResize = () => {
    resize?.sync(translate('freeResize'), translate('welcomeFinish'), welcome.active);
    refreshNativeMenu();
  };
  let appliedSettings = settings;
  let privacyStatus = false;
  let powerSaveStatus: PowerSavePayload | undefined;
  const syncStatus = () => {
    const reason = powerSaveStatus?.reason;
    statusBadge.textContent = privacyStatus
      ? translate('privacyActive')
      : reason && reason !== 'fullscreen'
        ? translate('powerSaveApp', { app: reason })
        : translate('powerSaveActive');
    statusBadge.classList.toggle('hidden', !privacyStatus && !powerSaveStatus?.active);
  };
  let eventRevision = 0;
  const syncPresentation = () => {
    syncStageHost();
    syncStatus();
  };
  const applySettings = async (next: AppSettings) => {
    if (next.activePreset !== settings.activePreset) rememberSkin(next.activePreset);
    settings = next;
    void runAction(() => syncCursor(next));
    syncPresentation();
    welcome.sync();
    syncResize();
    refreshMusic();
    if (!menu.classList.contains('hidden')) positionMenu();
    if (settings !== next || appliedSettings === next) return;
    const previous = appliedSettings.customCameraOrbit;
    const presetChanged = appliedSettings.cameraPreset !== next.cameraPreset;
    appliedSettings = next;
    await scene.applySettings(next);
    if (appliedSettings !== next) return;
    const orbit = next.customCameraOrbit;
    if (presetChanged || previous?.yaw !== orbit?.yaw || previous?.pitch !== orbit?.pitch) {
      if (orbit) scene.setCameraOrbit(orbit, presetChanged);
      else if (!presetChanged) scene.resetCameraView();
    }
  };

  const applyPreferences = async (patch: PreferencesPatch) => {
    const revision = eventRevision;
    const next = await updatePreferences(patch);
    if (revision === eventRevision) await applySettings(next);
  };
  let windowRevision = 0;
  async function syncSettingsWindow() {
    const revision = windowRevision;
    const visible = await invoke<boolean>('settings_window_open');
    if (revision === windowRevision) welcome.settingsVisibility(visible);
  }
  const welcome = mountWelcome(stageHost, scene, () => settings, key => translate(key),
    patch => runAction(() => applyPreferences(patch)), async target => {
      await openSettings(target);
      // Window events can arrive after the command result on WKWebView.
      if (isTauriRuntime) await syncSettingsWindow();
    }, currentPerms, clearFeedback, hidden);
  if (isTauriRuntime) {
    await listen<boolean>('taeng-settings-open', ({ payload }) => {
      windowRevision++;
      welcome.settingsVisibility(payload);
    });
    await syncSettingsWindow();
  }
  const togglePosture = () => applyPreferences({ posture: nextPosture(settings.posture) });

  function setPrivacy(active: boolean): void {
    privacyActive = active;
    if (active) fx.defer();
    else void fx.show();
    if (active) {
      pressedVks.clear();
      clearFeedback();
    }
    scene.setPrivacy(active);
    void focus.tick();
    refreshMusic();
  }

  if (isTauriRuntime) {
    void listen<AudioBeat>('taeng-audio-beat', ({ payload }) => {
      if (!hidden() && settings.audioBeat && track && !privacyActive && !powerSaveActive) scene.setAudioBeat(payload);
    }).catch(console.error);
    let revision = 0;
    void listen<unknown>('taeng-music-playing', ({ payload }) => {
      revision++;
      track = parseTrack(payload);
      refreshMusic();
    }).then(async () => {
      const before = revision;
      const playing = await invoke<unknown>('get_music_playing');
      if (before === revision) {
        track = parseTrack(playing);
        refreshMusic();
      }
    }).catch(console.error);
  }

  function onPreviewState(stateName: string) {
    const s = stateName as PetAnimationState;
    forcedPreview = s === 'idle' ? null : s;
    if (forcedPreview === 'privacy') {
      pressedVks.clear();
      clearFeedback();
    }
    scene.setForcedPreview(forcedPreview);
    void fx.show();
    void focus.tick();
    refreshMusic();
  }

  // The native hook can arrive before or after the webview event. Let the
  // local gesture own feedback whenever the press started on the stage.
  let middlePointer: number | null = null;
  let trackingMenu = false;
  let localMiddle = false;
  let globalMiddle = false;
  const middleClick = () => {
    if (privacyActive || forcedPreview === 'privacy') return;
    scene.triggerMouseDown('middle');
    scene.triggerMouseUp('middle');
    if (settings.globalInputEnabled && settings.showMouseClickHints && menu.classList.contains('hidden')) {
      showFeedback('mouse', translate('middleMouseClick'));
    }
  };

  const wheelHint = (delta: number) => {
    if (!settings.globalInputEnabled || !settings.showMouseWheelHints || !delta ||
        privacyActive || forcedPreview === 'privacy' || !menu.classList.contains('hidden')) return;
    const arrow = delta > 0 ? '↑' : '↓';
    showFeedback('wheel', arrow, { comboKey: `wheel:${arrow}` });
  };
  // The canvas plays its own wheel reaction when a global hook is unavailable.
  // Avoid a second sound and particle burst for the same scroll.
  stageHost.addEventListener('wheel', e => {
    if (e.target !== scene.getDomElement()) return;
    if (resize?.active || trackingMenu || (isTauriRuntime && settings.globalInputEnabled && currentPerms.hookActive)) {
      e.stopPropagation();
    } else {
      wheelHint(-e.deltaY);
    }
  }, { capture: true, passive: true });

  await subscribeRuntimeEvents({
    onSettings: (next) => {
      eventRevision++;
      void runAction(() => applySettings(next));
    },
    onPermissionStatus: (perms) => {
      currentPerms = perms;
      welcome.refreshPermissions(perms);
    },
    onInput: (input) => {
      if (hidden()) return;
      if ((resize?.active || trackingMenu) && input.kind !== 'keyUp' && input.kind !== 'mouseUp' && input.kind !== 'privacyTyping') return;
      if (input.kind === 'keyDown') {
        if (privacyActive || forcedPreview === 'privacy' || !menu.classList.contains('hidden')) return;
        pressedVks.add(input.vk);
        scene.triggerKeyDown(input.vk, input.repeat);
        if (settings.globalInputEnabled && settings.showKeyBubbles && !input.repeat && !MODIFIER_VKS.has(input.vk)) {
          const macOS = currentPerms.platform === 'macos';
          const rawLabel = scene.getKeyBubbleLabel(input.vk, macOS);
          if (rawLabel) {
            const { prefix, isChord } = formatChordPrefix(macOS);
            const label = `${prefix}${localizeKeyLabel(rawLabel)}`;
            showFeedback('key', label, { vk: input.vk, comboKey: `key:${label}`, isChord });
          }
        }
      } else if (input.kind === 'keyUp') {
        pressedVks.delete(input.vk);
        scene.triggerKeyUp(input.vk);
      } else if (input.kind === 'mouseMove') {
        scene.triggerMouseMove(input.nx, input.ny);
      } else if (input.kind === 'mouseDown') {
        if (input.button === 'middle') {
          globalMiddle = true;
          return;
        }
        scene.triggerMouseDown(input.button);
        if (settings.globalInputEnabled && settings.showMouseClickHints && !privacyActive
          && forcedPreview !== 'privacy' && menu.classList.contains('hidden')) {
          const buttonLabel = input.button === 'left'
            ? 'leftMouseClick'
            : input.button === 'right'
              ? 'rightMouseClick'
              : null;
          if (buttonLabel) showFeedback('mouse', translate(buttonLabel));
        }
      } else if (input.kind === 'mouseUp') {
        if (input.button === 'middle') {
          if (globalMiddle && !localMiddle) middleClick();
          globalMiddle = localMiddle = false;
          return;
        }
        scene.triggerMouseUp(input.button);
      } else if (input.kind === 'mouseWheel') {
        scene.triggerMouseWheel(input.delta);
        wheelHint(input.delta);
      } else if (input.kind === 'privacyTyping') {
        setPrivacy(true);
      }
    },
    onPrivacy: (active) => {
      privacyRevision++;
      setPrivacy(active);
      privacyStatus = active;
      syncStatus();
    },
    onPowerSave: (payload) => {
      powerRevision++;
      powerSaveActive = payload.active;
      if (powerSaveActive) fx.defer();
      else void fx.show();
      scene.setPowerSave(powerSaveActive);
      void focus.tick();
      refreshMusic();
      powerSaveStatus = payload;
      syncStatus();
    },
    onPreviewState,
  });
  void runAction(() => syncCursor(settings));

  if (!isTauriRuntime) {
    window.addEventListener('keyup', (e) => {
      const vk = e.keyCode || 0x41;
      pressedVks.delete(vk);
      scene.triggerKeyUp(vk);
    });
    window.addEventListener('blur', () => {
      for (const vk of pressedVks) scene.triggerKeyUp(vk);
      pressedVks.clear();
      scene.triggerMouseUp('left');
      scene.triggerMouseUp('right');
    });
  }

  // Direct local interaction: left click pets Taenggeu; in Tauri drag repositions window
  let finishCharacterGesture: ReturnType<typeof welcome.beginGesture> | undefined;
  let dragStartPos: { x: number; y: number; screenX: number; screenY: number } | null = null;
  let dragPointerId: number | null = null;
  let dragInProgress = false;
  let lastDragSample: { x: number; y: number; t: number } | null = null;
  let dragVelocity = { vx: 0, vy: 0 };
  if (isTauriRuntime) {
    let frame: (active: boolean) => void;
    resize = mountPetResize(
      () => settings,
      () => dragInProgress || dragPointerId !== null || middlePointer !== null,
      runAction, active => {
        frame(active);
        scene.setStrokingEnabled(!active);
        if (active) {
          clearFeedback();
          scene.getDomElement().classList.remove('can-drag');
        } else if (!hidden()) stageHost.focus({ preventScroll: true });
      });
    frame = mountPetHit(scene);
    syncResize();
    const tour = stageHost.querySelector('.welcome');
    if (tour) new MutationObserver(syncResize).observe(tour, { attributes: true, attributeFilter: ['hidden'] });
  }
  let lastHitSignature = '';

  const describeDomTarget = (target: EventTarget | null): string => {
    if (!(target instanceof Element)) return 'non-element';
    const tag = target.tagName.toLowerCase();
    const id = target.id ? `#${target.id}` : '';
    const cls = typeof target.className === 'string' && target.className.trim()
      ? `.${target.className.trim().split(/\s+/).slice(0, 2).join('.')}`
      : '';
    return `${tag}${id}${cls}`;
  };

  const releaseCaptureIfHeld = () => {
    if (dragPointerId === null) return;
    try {
      if (stageHost.hasPointerCapture(dragPointerId)) {
        stageHost.releasePointerCapture(dragPointerId);
      }
    } catch {
      // Ignore synthetic or already-released pointer IDs.
    }
    dragPointerId = null;
  };

  const syncHoverState = (clientX: number, clientY: number, domTarget: EventTarget | null) => {
    const domEl = scene.getDomElement();
    const hit = scene.hitTestInteractive(clientX, clientY);
    const canDrag = !resize?.active && !settings.clickThrough && !settings.positionLocked && hit.hit;
    domEl.classList.toggle('can-drag', canDrag);
    const cursor = domEl.classList.contains('dragging')
      ? 'grabbing'
      : canDrag
        ? 'grab'
        : 'default';
    const signature = `${hit.hit}|${hit.target ?? 'none'}|${cursor}|${settings.positionLocked}|${settings.clickThrough}`;
    if (signature !== lastHitSignature) {
      lastHitSignature = signature;
      logDragDebug('pointer.hit_change', {
        hit: hit.hit,
        target: hit.target,
        meshName: hit.meshName,
        clientX: Math.round(clientX),
        clientY: Math.round(clientY),
        cursor,
        positionLocked: settings.positionLocked,
        clickThrough: settings.clickThrough,
        domTarget: describeDomTarget(domTarget),
      });
    }
    return hit;
  };

  const gesture = new MiddleOrbitGesture();
  let practiceGesture: CameraOrbit | undefined;
  const cancelOrbit = () => {
    if (middlePointer === null) return;
    const id = middlePointer;
    middlePointer = null;
    if (stageHost.hasPointerCapture(id)) stageHost.releasePointerCapture(id);
    scene.setStrokingEnabled(menu.classList.contains('hidden'));
    gesture.cancel();
    if (settings.customCameraOrbit) scene.setCameraOrbit(settings.customCameraOrbit);
    else scene.resetCameraView();
  };
  // Capture before OrbitControls can start its default middle-button zoom.
  stageHost.addEventListener('pointerdown', (e) => {
    if (resize?.active || settings.clickThrough || e.button !== 1 || (e.target !== scene.getDomElement() && e.target !== stageHost)
      || dragInProgress || dragPointerId !== null || !menu.classList.contains('hidden')) return;
    e.preventDefault();
    e.stopPropagation();
    middlePointer = e.pointerId;
    scene.setStrokingEnabled(false);
    localMiddle = isTauriRuntime && settings.globalInputEnabled;
    const start = scene.getCameraOrbit();
    practiceGesture = welcome.orbitStart(start);
    gesture.down(e.clientX, e.clientY, start);
    try { stageHost.setPointerCapture(e.pointerId); } catch { /* window listeners still work */ }
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (middlePointer !== e.pointerId) return;
    const orbit = gesture.move(e.clientX, e.clientY);
    if (orbit && (!practiceGesture || welcome.practicing)) scene.setCameraOrbit(orbit, !!practiceGesture);
  });
  window.addEventListener('pointerup', (e) => {
    if (middlePointer !== e.pointerId) return;
    middlePointer = null;
    scene.setStrokingEnabled(menu.classList.contains('hidden'));
    const result = gesture.up(e.clientX, e.clientY, e.timeStamp);
    if (practiceGesture && !welcome.practicing) return;
    if (result === 'click') middleClick();
    else if (result === 'reset') {
      scene.resetCameraView();
      if (!practiceGesture) void runAction(() => applyPreferences({ cameraPreset: settings.cameraPreset }));
    } else if (result) {
      scene.setCameraOrbit(result, !!practiceGesture);
      if (practiceGesture) welcome.rotated(practiceGesture);
      else void runAction(() => applyPreferences({ customCameraOrbit: result }));
    }
  });
  for (const name of ['pointercancel', 'lostpointercapture'] as const) {
    stageHost.addEventListener(name, (e) => {
      if (middlePointer === e.pointerId) cancelOrbit();
    });
  }
  window.addEventListener('blur', cancelOrbit);

  stageHost.addEventListener('pointerdown', (e) => {
    if (resize?.active || (settings.clickThrough && !e.altKey)) return;
    const targetNode = e.target as Node | null;
    const isOverlay = Boolean(
      targetNode && menu.contains(targetNode),
    );
    const cardDrag = welcome.cardDrag(e.target);
    const hit = cardDrag ? { hit: true, target: null, meshName: null }
      : syncHoverState(e.clientX, e.clientY, e.target);
    let rejectReason: string | null = null;
    if (e.button !== 0) rejectReason = 'non_left_button';
    else if (isOverlay) rejectReason = 'overlay_target';
    else if (!menu.classList.contains('hidden')) rejectReason = 'menu_open';
    else if (settings.positionLocked) rejectReason = 'position_locked';
    else if (dragInProgress) rejectReason = 'drag_in_progress';
    else if (!hit.hit) rejectReason = 'outside_interactive_target';

    const accepted = rejectReason === null;
    logDragDebug('pointer.down', {
      button: e.button,
      altKey: e.altKey,
      clientX: Math.round(e.clientX),
      clientY: Math.round(e.clientY),
      domTarget: describeDomTarget(e.target),
      hit: hit.hit,
      hitTarget: hit.target,
      meshName: hit.meshName,
      positionLocked: settings.positionLocked,
      clickThrough: settings.clickThrough,
      accepted,
      rejectReason,
    });

    if (e.button !== 0 || isOverlay || middlePointer !== null) return;
    if (!accepted && rejectReason !== 'position_locked') return;
    if (!hit.hit || dragInProgress || dragPointerId !== null) return;

    const now = performance.now();
    finishCharacterGesture = hit.target === 'character' ? welcome.beginGesture() : undefined;
    dragStartPos = { x: e.clientX, y: e.clientY, screenX: e.screenX, screenY: e.screenY };
    dragPointerId = e.pointerId;
    lastDragSample = { x: e.clientX, y: e.clientY, t: now };
    dragVelocity = { vx: 0, vy: 0 };
    try {
      if (isTauriRuntime) stageHost.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable.
    }
  });

  const movePointer = async (e: PointerEvent) => {
    if (middlePointer !== null) return;
    if (!dragInProgress) {
      syncHoverState(e.clientX, e.clientY, e.target);
    }
    if (e.pointerId !== dragPointerId || !dragStartPos || dragInProgress) return;
    if (!isTauriRuntime || settings.positionLocked) {
      if (Math.hypot(e.clientX - dragStartPos.x, e.clientY - dragStartPos.y) > 5) finishCharacterGesture = undefined;
      return;
    }
    const windows = currentPerms.platform === 'windows';
    if (windows && e.type !== 'pointerup' && e.buttons !== 1) {
      finishPointerAttempt('pointer.cancel', e);
      return;
    }
    const now = performance.now();
    if (lastDragSample) {
      const dtSec = Math.max(0.008, (now - lastDragSample.t) / 1000);
      dragVelocity = {
        vx: (e.clientX - lastDragSample.x) / dtSec,
        vy: (e.clientY - lastDragSample.y) / dtSec,
      };
    }
    lastDragSample = { x: e.clientX, y: e.clientY, t: now };
    const dist = Math.hypot(e.clientX - dragStartPos.x, e.clientY - dragStartPos.y);
    // Window layout changes can move the client point under a stationary cursor.
    if (windows && Math.hypot(e.screenX - dragStartPos.screenX, e.screenY - dragStartPos.screenY) <= 5) return;
    if (dist > 5) {
      const drag = { x: dragStartPos.x, y: dragStartPos.y,
        dx: e.clientX - dragStartPos.x, dy: e.clientY - dragStartPos.y };
      const { vx, vy } = dragVelocity;
      dragStartPos = null;
      lastDragSample = null;
      const finish = finishCharacterGesture;
      releaseCaptureIfHeld();
      dragInProgress = true;
      const domEl = scene.getDomElement();
      domEl.classList.add('dragging');
      scene.setDragging(true, vx, vy);
      logDragDebug('drag.js.threshold_reached', {
        dist: Number(dist.toFixed(2)),
        vx: Math.round(vx),
        vy: Math.round(vy),
        clientX: Math.round(e.clientX),
        clientY: Math.round(e.clientY),
      });
      const startedAt = performance.now();
      logDragDebug('drag.js.invoke_start', {
        positionLocked: settings.positionLocked,
        clickThrough: settings.clickThrough,
      });
      await runAction(async () => {
        try {
          const pos = await startWindowDrag(drag);
          logDragDebug('drag.js.invoke_done', {
            pos,
            elapsedMs: Math.round(performance.now() - startedAt),
          });
          if (pos) {
            finish?.(true);
            await saveWindowPosition(pos.x, pos.y);
          }
        } catch (error) {
          logDragDebug('drag.js.invoke_error', {
            error: error instanceof Error ? error.message : String(error),
            elapsedMs: Math.round(performance.now() - startedAt),
          });
          throw error;
        } finally {
          dragInProgress = false;
          domEl.classList.remove('dragging');
          scene.setDragging(false, 0, 0);
        }
      });
    }
  };
  stageHost.addEventListener('pointermove', movePointer);

  stageHost.addEventListener('pointerleave', () => {
    if (dragInProgress) return;
    const domEl = scene.getDomElement();
    domEl.classList.remove('can-drag');
    const signature = `false|none|default|${settings.positionLocked}|${settings.clickThrough}`;
    if (signature !== lastHitSignature) {
      lastHitSignature = signature;
      logDragDebug('pointer.hit_change', {
        hit: false,
        target: null,
        meshName: null,
        cursor: 'default',
        positionLocked: settings.positionLocked,
        clickThrough: settings.clickThrough,
        reason: 'pointerleave',
      });
    }
  });

  const finishPointerAttempt = (kind: 'pointer.up' | 'pointer.cancel', e?: PointerEvent) => {
    if (e && e.pointerId !== dragPointerId) return;
    const distFromStart = dragStartPos && e
      ? Number(Math.hypot(e.clientX - dragStartPos.x, e.clientY - dragStartPos.y).toFixed(2))
      : null;
    if (kind === 'pointer.up' && e?.button === 0 && !settings.clickThrough && distFromStart !== null && distFromStart <= 5
      && scene.hitTestInteractive(e.clientX, e.clientY).target === 'character') {
      finishCharacterGesture?.(false, e);
    }
    if (dragStartPos || dragInProgress) {
      logDragDebug(kind, {
        button: e?.button ?? null,
        clientX: e ? Math.round(e.clientX) : null,
        clientY: e ? Math.round(e.clientY) : null,
        hadDragStart: Boolean(dragStartPos),
        dragInProgress,
        distFromStart,
      });
    }
    finishCharacterGesture = undefined;
    dragStartPos = null;
    lastDragSample = null;
    releaseCaptureIfHeld();
  };

  window.addEventListener('pointerup', (e) => {
    // WebView2 may coalesce a quick press and release without a move sample.
    if (currentPerms.platform === 'windows' && e.button === 0 && e.pointerId === dragPointerId) {
      void movePointer(e);
    }
    finishPointerAttempt('pointer.up', e);
    if (!isTauriRuntime && (e.button === 0 || e.button === 2)) {
      scene.triggerMouseUp(e.button === 2 ? 'right' : 'left');
    }
  });

  stageHost.addEventListener('lostpointercapture', (e) => {
    // Ignore capture transfers from the canvas and intentional native handoff.
    if (e.target === stageHost && dragStartPos) finishPointerAttempt('pointer.cancel', e);
  });

  window.addEventListener('pointercancel', (e) => {
    finishPointerAttempt('pointer.cancel', e);
  });

  window.addEventListener('blur', () => {
    finishPointerAttempt('pointer.cancel');
    scene.getDomElement().classList.remove('can-drag');
  });

  function syncVisibility() {
    scene.setPaused(hidden());
    welcome.tryGift();
    if (hidden()) {
      if (nativeHidden) resize?.cancel();
      finishPointerAttempt('pointer.cancel');
      cancelOrbit();
      globalMiddle = localMiddle = false;
      pressedVks.clear();
      clearFeedback();
      fx.defer();
      scene.setAudioBeat(null);
    }
    syncRewards();
    void fx.show();
    refreshMusic();
    void focus.tick();
  }
  document.addEventListener('visibilitychange', syncVisibility);
  if (isTauriRuntime) {
    type VisualState = [hidden: boolean, privacy: boolean, saving: boolean, manual: boolean];
    let revision = 0;
    const restore = ([paused, privacy, saving, manual]: VisualState) => {
      manuallyHidden = manual;
      refreshNativeMenu();
      nativeHidden = paused;
      if (privacyActive !== privacy) setPrivacy(privacy);
      privacyStatus = privacy;
      if (powerSaveActive !== saving) {
        powerSaveActive = saving;
        powerSaveStatus = { active: saving, reason: null };
        scene.setPowerSave(saving);
      }
      syncStatus();
      syncVisibility();
    };
    await listen<VisualState>('taeng-visibility', event => {
      revision++;
      restore(event.payload);
    });
    const before = revision;
    const privacyBefore = privacyRevision, powerBefore = powerRevision;
    const initial = await invoke<VisualState>('visual_state');
    if (before === revision) {
      if (privacyBefore !== privacyRevision) initial[1] = privacyActive;
      if (powerBefore !== powerRevision) initial[2] = powerSaveActive;
      restore(initial);
    }
  } else syncVisibility();

  const margin = 8;
  let menuAnchor = { x: 0, y: 0 };
  const positionMenu = () => {
    const { offsetWidth: width, offsetHeight: height } = menu;
    menu.style.left = `${Math.max(margin, Math.min(menuAnchor.x, window.innerWidth - width - margin))}px`;
    menu.style.top = `${Math.max(margin, Math.min(menuAnchor.y, window.innerHeight - height - margin))}px`;
  };
  const showMenu = (x: number, y: number) => {
    menuAnchor = { x, y };
    for (const button of menuItems) {
      if (button.dataset.presetId) {
        const preset = BUILTIN_PRESETS.find(p => p.presetId === button.dataset.presetId);
        button.disabled = !preset || !!lockedPresetPart(preset, collected, isTauriRuntime);
      }
      if (button.dataset.cameraPreset) {
        button.setAttribute('aria-checked', String(button.dataset.cameraPreset === settings.cameraPreset));
      }
    }
    scene.setStrokingEnabled(false);
    menu.classList.remove('hidden');
    stageHost.setAttribute('aria-expanded', 'true');
    menu.scrollTop = 0;
    positionMenu();
    menuItems[0].focus({ preventScroll: true });
  };
  const closeMenu = (restoreFocus = false, practiced = true) => {
    if (menu.classList.contains('hidden')) return;
    menu.classList.add('hidden');
    welcome.menuClosed(practiced);
    scene.setStrokingEnabled(true);
    stageHost.setAttribute('aria-expanded', 'false');
    if (restoreFocus) stageHost.focus({ preventScroll: true });
  };

  type NativeMenu = {
    language: Language;
    collectionKey: string;
    menu: Menu;
    clickThrough: CheckMenuItem;
    cursor?: CheckMenuItem;
    visibility: MenuItem;
    updates: MenuItem;
    positionLock: MenuItem;
    free: MenuItem;
    sizes: Array<[number, CheckMenuItem]>;
    cameras: Array<[CameraPresetId, CheckMenuItem]>;
    resources: Resource[];
  };
  let nativeMenu: NativeMenu | undefined;
  let updateInfo: UpdateInfo | null = null;
  let nativePopupRequest = 0;
  let nativePopup = Promise.resolve();

  const releaseResources = async (resources: Resource[]) => {
    // Release parents first, then each separately allocated menu item/channel.
    for (const resource of resources.reverse()) {
      try {
        await resource.close();
      } catch (error) {
        console.error(error);
      }
    }
  };

  const createNativeMenu = async (locale: Language, collectionKey: string): Promise<NativeMenu> => {
    const { CheckMenuItem, Menu, MenuItem, Submenu } = await import('@tauri-apps/api/menu');
    const label = createDesktopTranslator(locale);
    const resources: Resource[] = [];
    const track = <T extends Resource>(resource: T): T => {
      resources.push(resource);
      return resource;
    };
    const systemItem = async (key: string, id: string) =>
      track(await MenuItem.new({ text: label(key), id }));
    const item = async (key: string, action: () => Promise<void>) =>
      track(await MenuItem.new({ text: label(key), action: () => void runAction(action) }));

    try {
      const entries = [];
      for (const action of focusActions) {
        entries.push(track(await MenuItem.new({
          text: actionLabel(locale, action), action: () => focus.command(action),
        })));
      }
      const focusMenu = track(await Submenu.new({ text: copy[locale].focus, items: entries }));
      const settingsItem = await item('openSettings', welcome.visitSettings);
      const presetItems = [];
      for (const preset of BUILTIN_PRESETS) {
        if (lockedPresetPart(preset, collected, isTauriRuntime)) continue;
        presetItems.push(await item(preset.presetId, () => applyPresetById(preset.presetId)));
      }
      const skins = track(await Submenu.new({ text: label('skin'), items: presetItems }));
      const cameras: NativeMenu['cameras'] = [];
      for (const spec of CAMERA_PRESETS) {
        cameras.push([spec.id, track(await CheckMenuItem.new({
          text: label(spec.label),
          action: () => void runAction(() => applyPreferences({ cameraPreset: spec.id })).finally(refreshNativeMenu),
        }))]);
      }
      const cameraMenu = track(await Submenu.new({
        text: label('cameraPreset'),
        items: cameras.map(([, entry]) => entry),
      }));
      const clickThrough = track(await CheckMenuItem.new({
        text: label('clickThrough'),
        action: () => void runAction(toggleClickThrough).finally(refreshNativeMenu),
      }));
      const positionLock = await item('lockPosition', () => applyPreferences({ positionLocked: !settings.positionLocked }));
      const visibility = await systemItem(manuallyHidden ? 'showPet' : 'hidePet', 'tray_show_hide');
      const cursor = CURSOR_AVAILABLE ? track(await CheckMenuItem.new({
        text: label('cursorEnabled'),
        enabled: currentPerms.platform === 'macos' || currentPerms.platform === 'windows',
        action: () => void runAction(() => applyPreferences({ cursorEnabled: !settings.cursorEnabled })).finally(refreshNativeMenu),
      })) : undefined;
      const sizes: NativeMenu['sizes'] = [];
      for (const percent of sizePresets) {
        sizes.push([percent, track(await CheckMenuItem.new({
          text: percent + '%',
          action: () => void runAction(() => resize!.preset(percent / 100)).finally(refreshNativeMenu),
        }))]);
      }
      const free = await item('freeResize', async () => resize!.arm());
      const reset = await item('resetPetSize', () => resize!.preset(1));
      const sizeMenu = track(await Submenu.new({
        text: label('resizePet'), items: [...sizes.map(([, entry]) => entry), reset],
      }));
      const updates = await systemItem('checkUpdates', 'tray_check_updates');
      const restart = await systemItem('restartPet', 'tray_restart');
      const quit = await systemItem('quitPet', 'tray_quit');
      const elevation = [];
      if (currentPerms.platform === 'windows') {
        const status = await getWindowsElevationStatus();
        if (status.supported && !status.elevated && !status.inProgress) {
          elevation.push(await systemItem('restartAsAdministrator', 'tray_restart_as_administrator'));
        }
      }
      const menu = track(await Menu.new({
        items: [settingsItem, free, sizeMenu, focusMenu, skins, cameraMenu,
          { item: 'Separator' }, clickThrough, ...(cursor ? [cursor] : []), positionLock, visibility,
          { item: 'Separator' }, updates, restart, ...elevation, quit],
      }));
      return { language: locale, collectionKey, menu, clickThrough, cursor, visibility, updates, positionLock, cameras, free, sizes, resources };
    } catch (error) {
      await releaseResources(resources);
      throw error;
    }
  };

  async function syncNativeMenu() {
    const locale = language;
    const collectionKey = String(collected.signedIn) + [...collected].sort().join(',');
    const previous = nativeMenu;
    const replace = !previous || previous.language !== locale || previous.collectionKey !== collectionKey;
    const next = replace ? await createNativeMenu(locale, collectionKey) : previous;
    const label = createDesktopTranslator(locale);
    try {
      await Promise.all([
        next.free.setEnabled(!nativeHidden && !!resize?.available),
        next.clickThrough.setChecked(settings.clickThrough),
        next.cursor?.setChecked(settings.cursorEnabled),
        next.positionLock.setText(label(settings.positionLocked ? 'unlockPosition' : 'lockPosition')),
        next.visibility.setText(label(manuallyHidden ? 'showPet' : 'hidePet')),
        next.updates.setText(!updateInfo?.hasUpdate ? label('checkUpdates')
          : label(updateInfo.canInstall ? 'updateAndRestart' : 'openReleasePage') + ' · v' + updateInfo.latestVersion),
        ...next.sizes.map(([percent, entry]) => entry.setChecked(percent === Math.round(settings.scale * 100))),
        ...next.cameras.map(([id, entry]) => entry.setChecked(id === settings.cameraPreset)),
      ]);
      if (replace) {
        const { TrayIcon } = await import('@tauri-apps/api/tray');
        const tray = await TrayIcon.getById('taenggeu-tray');
        if (!tray) throw Error('Missing tray');
        await tray.setMenu(next.menu);
        nativeMenu = next;
        if (previous) await releaseResources(previous.resources);
      }
      return next;
    } catch (error) {
      if (replace) await releaseResources(next.resources);
      throw error;
    }
  }

  // Serialize swaps with popup lifetime so a locale/reward change cannot
  // release a menu while the OS is tracking it.
  if (isTauriRuntime) {
    let queued = false;
    refreshNativeMenu = () => {
      if (queued) return;
      queued = true;
      nativePopup = nativePopup.then(async () => {
        queued = false;
        await syncNativeMenu();
      }).catch(console.error);
    };
    refreshNativeMenu();
    void subscribeUpdateProgress(({ stage, info }) => {
      if (!info || (stage !== 'available' && stage !== 'up-to-date')) return;
      updateInfo = info;
      refreshNativeMenu();
    }).then(async () => {
      const cached = await getCachedUpdateInfo();
      if (!updateInfo && cached) {
        updateInfo = cached;
        refreshNativeMenu();
      }
    }).catch(console.error);
  }

  const openContextMenu = (x: number, y: number) => {
    if (resize?.active || dragInProgress || settings.clickThrough) return;
    finishPointerAttempt('pointer.cancel');
    cancelOrbit();
    if (!isTauriRuntime) {
      showMenu(x, y);
      return;
    }
    scene.setStrokingEnabled(false);
    trackingMenu = true;
    clearFeedback();
    const request = ++nativePopupRequest;
    let displayed = false;
    nativePopup = nativePopup.then(async () => {
      if (request !== nativePopupRequest) return;
      const shared = await syncNativeMenu();
      if (request !== nativePopupRequest) return;
      if (shared.language !== language) return openContextMenu(x, y);
      await shared.menu.popup(new LogicalPosition(x, y));
      displayed = true;
    }).catch((error) => {
      if (request === nativePopupRequest) {
        console.error(error);
        actionError.textContent = translate('actionError');
        actionError.hidden = false;
      }
    }).finally(() => {
      if (request === nativePopupRequest) {
        trackingMenu = false;
        scene.setStrokingEnabled(!resize?.active);
        welcome.menuClosed(displayed);
      }
    });
  };

  window.addEventListener('languagechange', () => {
    syncPresentation();
    welcome.sync();
    syncResize();
    refreshMusic();
    if (!menu.classList.contains('hidden')) positionMenu();
  });

  window.addEventListener('contextmenu', (e) => {
    // OrbitControls suppresses the browser's default menu on the preview canvas.
    if (e.defaultPrevented && e.target !== scene.getDomElement()) return;
    e.preventDefault();
    welcome.menu(scene.hitTestInteractive(e.clientX, e.clientY).target === 'character',
      anchor => openContextMenu(anchor ?? e.clientX, e.clientY));
  });
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  stageHost.addEventListener('keydown', (e) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    e.preventDefault();
    const { left, top } = stageHost.getBoundingClientRect();
    welcome.menu(true, anchor => openContextMenu(anchor ?? left + margin, top + margin));
  });
  window.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target as Node)) closeMenu();
  });
  window.addEventListener('blur', () => closeMenu(false, false));
  window.addEventListener('keydown', (e) => {
    if (menu.classList.contains('hidden')) return;
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault();
      closeMenu(true);
      return;
    }
    const index = menuItems.indexOf(document.activeElement as HTMLButtonElement);
    const count = menuItems.length;
    const next = {
      ArrowDown: (index + 1) % count,
      ArrowUp: (index + count - 1) % count,
      Home: 0,
      End: count - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    menuItems[next].focus();
  });

  function toggleSound() {
    return applyPreferences({ soundEnabled: !settings.soundEnabled });
  }

  function toggleClickThrough() {
    return applyPreferences({ clickThrough: !settings.clickThrough });
  }

  for (const button of soundButtons) {
    button.addEventListener('click', () => {
      if (menu.contains(button)) closeMenu(true);
      void runAction(toggleSound);
    });
  }

  const actions: Record<string, () => Promise<void>> = {
    'open-settings': welcome.visitSettings,
    'toggle-posture': togglePosture,
    'toggle-click-through': toggleClickThrough,
  };
  for (const button of menuItems) {
    const action = button.dataset.cameraPreset
      ? () => applyPreferences({ cameraPreset: normalizeCameraPreset(button.dataset.cameraPreset) })
      : button.dataset.presetId
        ? () => applyPresetById(button.dataset.presetId!)
        : actions[button.dataset.action ?? ''];
    if (!action) continue;
    button.addEventListener('click', () => {
      void runAction(action);
      closeMenu(true);
    });
  }

  if (import.meta.env.DEV && !isTauriRuntime) {
    const { mountWorkbench } = await import('./devWorkbench');
    mountWorkbench({
      replayWelcome: welcome.replay, stageHost, scene, focus, unlock: fx.enqueue, applyPresetById, applyPreferences, runAction, onPreviewState,
      settings: () => settings,
      playing: () => track,
      play(next) {
        track = next;
        paused = null;
        window.clearTimeout(pauseTimer);
        refreshMusic();
      },
    });
  }

  window.addEventListener('resize', () => {
    scene.resize();
    if (!menu.classList.contains('hidden')) positionMenu();
  });
}

void bootstrap().catch((error) => {
  console.error(error);
  const alert = document.getElementById('action-error')!;
  const language = resolveLanguage(normalizeLanguagePreference(document.documentElement.lang));
  alert.textContent = createDesktopTranslator(language)('actionError');
  alert.hidden = false;
});
