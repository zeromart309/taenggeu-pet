import '../style.css';
import { applyTranslations, normalizeLanguagePreference, resolveLanguage, type Language } from '../i18n';
import { createDesktopTranslator } from '../i18n/desktop';
import type { Resource } from '@tauri-apps/api/core';
import { LogicalPosition } from '@tauri-apps/api/dpi';
import type { CheckMenuItem, Menu } from '@tauri-apps/api/menu';
import { bakeCursorPack, buildCursorPackSignature } from '../cursor/baker';
import { createStage } from '../engine/createStage';
import type { TaenggeuStage } from '../engine/stage';
import {
  applyBuiltinPreset,
  applyBakedCursorPack,
  getPermissionStatus,
  getSettings,
  isTauriRuntime,
  openSettings,
  openWorkshop,
  requestInputPermission,
  saveWindowPosition,
  startWindowDrag,
  subscribeRuntimeEvents,
  updatePreferences,
  type PreferencesPatch,
} from '../platform/bridge';
import { BUILTIN_PRESETS } from '../workshop/catalog';
import type {
  AppSettings,
  CameraPresetId,
  PermissionStatus,
  PetAnimationState,
  PostureId,
  PowerSavePayload,
  RenderModeId,
} from '../state/types';

const CAMERA_CYCLE: CameraPresetId[] = ['classic-desk', 'front-closeup', 'top-down', 'corner-peek'];
const POSTURE_CYCLE: PostureId[] = ['standing', 'sitting', 'auto'];

function nextPosture(cur: PostureId | undefined): PostureId {
  const idx = POSTURE_CYCLE.indexOf(cur ?? 'standing');
  return POSTURE_CYCLE[(idx + 1) % POSTURE_CYCLE.length];
}

async function bootstrap(): Promise<void> {
  const stageHost = document.getElementById('pet-stage-host') as HTMLDivElement;
  const webBar = document.getElementById('web-preview-bar') as HTMLDivElement;
  const permissionPill = document.getElementById('permission-pill') as HTMLDivElement;
  const btnGrant = document.getElementById('btn-grant-permission') as HTMLButtonElement;
  const btnDismiss = document.getElementById('btn-dismiss-permission') as HTMLButtonElement;
  const statusBadge = document.getElementById('status-badge') as HTMLDivElement;
  const menu = document.getElementById('context-menu') as HTMLDivElement;
  const actionError = document.getElementById('action-error')!;
  const soundButtons = document.querySelectorAll<HTMLButtonElement>('[data-pet-sound]');
  const clickThroughButton = menu.querySelector<HTMLButtonElement>('[data-action="toggle-click-through"]')!;
  if (!isTauriRuntime) clickThroughButton.hidden = true;
  const menuItems = [...menu.querySelectorAll<HTMLButtonElement>('button:not([hidden])')];
  for (const button of menuItems) {
    button.setAttribute('role', button.hasAttribute('data-pet-sound') ? 'menuitemcheckbox' : 'menuitem');
    button.tabIndex = -1;
  }
  let language = resolveLanguage('system');
  let translate = createDesktopTranslator(language);
  const applyLocale = () => {
    document.documentElement.lang = language;
    applyTranslations(document, translate);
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

  if (!isTauriRuntime) {
    document.body.classList.add('web-preview-mode');
    webBar.classList.remove('hidden');
  }

  let settings = await getSettings();
  let cursorSignature = '';
  let cursorRevision = 0;
  const syncCursor = async (next: AppSettings) => {
    if (!isTauriRuntime) return;
    if (!next.cursorEnabled) {
      cursorSignature = '';
      cursorRevision++;
      return;
    }
    const signature = buildCursorPackSignature(next);
    if (signature === cursorSignature) return;
    cursorSignature = signature;
    const revision = ++cursorRevision;
    try {
      const permission = await getPermissionStatus();
      if (revision !== cursorRevision) return;
      const pack = await bakeCursorPack(next, permission.platform === 'macos' ? 'companion' : 'windows');
      if (revision === cursorRevision) await applyBakedCursorPack(pack);
    } catch (error) {
      if (revision !== cursorRevision) return;
      cursorSignature = '';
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
    stageHost.style.opacity = String(settings.opacity);
    document.documentElement.dataset.theme = settings.theme;
    if (!isTauriRuntime) stageHost.style.setProperty('--preview-size', `${settings.scale * 62.5}%`);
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
  let activeRenderMode: RenderModeId = settings.renderMode === '3d' ? '3d' : '2.5d';
  let stageSeq = 0;
  const stageOptions = { orbit: !isTauriRuntime, soundPreferences: true };
  let scene: TaenggeuStage = await createStage(activeRenderMode, stageHost, stageOptions);
  await scene.applySettings(settings);

  let mountedMode = activeRenderMode;
  let stageChange: Promise<void> = Promise.resolve();
  const ensureRenderMode = (mode: RenderModeId): Promise<void> => {
    const normalized: RenderModeId = mode === '3d' ? '3d' : '2.5d';
    if (normalized === activeRenderMode) return stageChange;
    const seq = ++stageSeq;
    activeRenderMode = normalized;
    stageChange = (async () => {
      // Keep the current canvas until the replacement is available.
      const nextStage = await createStage(normalized, stageHost, stageOptions);
      if (seq !== stageSeq) {
        nextStage.dispose();
        return;
      }
      scene.dispose();
      scene = nextStage;
      mountedMode = normalized;
      scene.setPrivacy(privacyActive);
      scene.setPowerSave(powerSaveActive);
      scene.setForcedPreview(forcedPreview);
    })().catch((error) => {
      if (seq === stageSeq) {
        activeRenderMode = mountedMode;
        stageChange = Promise.resolve();
      }
      throw error;
    });
    return stageChange;
  };

  let dismissedPermission = false;
  const updatePermissionBanner = (status: PermissionStatus) => {
    if (isTauriRuntime && settings.globalInputEnabled && !status.ready && !dismissedPermission) {
      permissionPill.classList.remove('hidden');
    } else {
      permissionPill.classList.add('hidden');
    }
  };

  let currentPerms = await getPermissionStatus();
  updatePermissionBanner(currentPerms);

  btnGrant.addEventListener('click', () => void runAction(async () => {
    currentPerms = await requestInputPermission('input_monitoring');
    updatePermissionBanner(currentPerms);
  }));

  btnDismiss.addEventListener('click', () => {
    dismissedPermission = true;
    permissionPill.classList.add('hidden');
  });

  const applyPresetById = async (presetId: string) => {
    const preset = BUILTIN_PRESETS.find((p) => p.presetId === presetId) ?? BUILTIN_PRESETS[0];
    const revision = eventRevision;
    const next = await applyBuiltinPreset(preset);
    if (revision === eventRevision) await applySettings(next);
  };

  let syncWebPostureBtn = () => {};
  let syncWebRenderBtn = () => {};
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
    syncWebPostureBtn();
    syncWebRenderBtn();
    syncStatus();
  };
  const applySettings = async (next: AppSettings) => {
    settings = next;
    void runAction(() => syncCursor(next));
    syncPresentation();
    if (!menu.classList.contains('hidden')) positionMenu();
    updatePermissionBanner(currentPerms);
    await ensureRenderMode(next.renderMode);
    if (settings !== next || appliedSettings === next) return;
    appliedSettings = next;
    await scene.applySettings(next);
  };

  const applyPreferences = async (patch: PreferencesPatch) => {
    const revision = eventRevision;
    const next = await updatePreferences(patch);
    if (revision === eventRevision) await applySettings(next);
  };
  const toggleRenderMode = () => applyPreferences({
    renderMode: settings.renderMode === '3d' ? '2.5d' : '3d',
  });
  const togglePosture = () => applyPreferences({ posture: nextPosture(settings.posture) });

  if (!isTauriRuntime) {
    const renderBtn = document.getElementById('web-render-btn') as HTMLButtonElement | null;
    const postureBtn = document.getElementById('web-posture-btn') as HTMLButtonElement | null;
    const privBtn = document.getElementById('web-privacy-btn') as HTMLButtonElement;
    const sleepBtn = document.getElementById('web-sleep-btn') as HTMLButtonElement;
    syncWebRenderBtn = () => {
      if (!renderBtn) return;
      const cur: RenderModeId = settings.renderMode === '3d' ? '3d' : '2.5d';
      renderBtn.classList.toggle('active', cur === '3d');
      renderBtn.textContent = translate('renderLabel', { mode: cur === '3d' ? '3D' : '2.5D' });
    };
    syncWebPostureBtn = () => {
      if (!postureBtn) return;
      const cur = settings.posture ?? 'standing';
      postureBtn.classList.toggle('active', cur !== 'standing');
      postureBtn.textContent = translate('postureLabel', { posture: translate(cur) });
    };
    syncWebRenderBtn();
    syncWebPostureBtn();

    renderBtn?.addEventListener('click', () => void runAction(toggleRenderMode));
    postureBtn?.addEventListener('click', () => void runAction(togglePosture));

    document.querySelectorAll<HTMLButtonElement>('[data-web-preset]').forEach((btn) => {
      btn.addEventListener('click', () => void runAction(() => applyPresetById(btn.dataset.webPreset!)));
    });
    privBtn?.addEventListener('click', () => {
      setPrivacy(!privacyActive);
      privBtn.classList.toggle('active', privacyActive);
    });
    sleepBtn?.addEventListener('click', () => {
      powerSaveActive = !powerSaveActive;
      sleepBtn.classList.toggle('active', powerSaveActive);
      scene.setPowerSave(powerSaveActive);
    });
  }

  function setPrivacy(active: boolean): void {
    privacyActive = active;
    if (active) pressedVks.clear();
    scene.setPrivacy(active);
  }

  await subscribeRuntimeEvents({
    onSettings: (next) => {
      eventRevision++;
      void runAction(() => applySettings(next));
    },
    onPermissionStatus: (perms) => {
      currentPerms = perms;
      updatePermissionBanner(perms);
    },
    onInput: (input) => {
      if (input.kind === 'keyDown') {
        if (privacyActive || forcedPreview === 'privacy' || !menu.classList.contains('hidden')) return;
        pressedVks.add(input.vk);
        scene.triggerKeyDown(input.vk, input.repeat);
      } else if (input.kind === 'keyUp') {
        pressedVks.delete(input.vk);
        scene.triggerKeyUp(input.vk);
      } else if (input.kind === 'mouseMove') {
        scene.triggerMouseMove(input.nx, input.ny);
      } else if (input.kind === 'mouseDown') {
        scene.triggerMouseDown(input.button);
      } else if (input.kind === 'mouseUp') {
        scene.triggerMouseUp(input.button);
      } else if (input.kind === 'mouseWheel') {
        scene.triggerMouseWheel(input.delta);
      } else if (input.kind === 'privacyTyping') {
        setPrivacy(true);
      }
    },
    onPrivacy: (active) => {
      setPrivacy(active);
      privacyStatus = active;
      syncStatus();
    },
    onPowerSave: (payload) => {
      powerSaveActive = payload.active;
      scene.setPowerSave(powerSaveActive);
      powerSaveStatus = payload;
      syncStatus();
    },
    onPreviewState: (stateName) => {
      const s = stateName as PetAnimationState;
      forcedPreview = s === 'idle' ? null : s;
      if (forcedPreview === 'privacy') pressedVks.clear();
      scene.setForcedPreview(forcedPreview);
    },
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
    window.addEventListener('wheel', (e) => {
      if (!menu.contains(e.target as Node)) scene.triggerMouseWheel(e.deltaY);
    }, { passive: true });
  }

  // Direct local interaction: left click pets Taenggeu; in Tauri drag repositions window
  let dragStartPos: { x: number; y: number } | null = null;
  let lastDragSample: { x: number; y: number; t: number } | null = null;
  let dragVelocity = { vx: 0, vy: 0 };

  stageHost.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const now = performance.now();
    dragStartPos = { x: e.clientX, y: e.clientY };
    lastDragSample = { x: e.clientX, y: e.clientY, t: now };
    dragVelocity = { vx: 0, vy: 0 };
    scene.triggerDirectPet();
  });

  stageHost.addEventListener('pointermove', async (e) => {
    if (!dragStartPos || !isTauriRuntime) return;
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
    if (dist > 5) {
      const { vx, vy } = dragVelocity;
      dragStartPos = null;
      lastDragSample = null;
      const domEl = scene.getDomElement();
      domEl.classList.add('dragging');
      scene.setDragging(true, vx, vy);
      const pos = await startWindowDrag();
      domEl.classList.remove('dragging');
      scene.setDragging(false, 0, 0);
      if (pos) {
        await saveWindowPosition(pos.x, pos.y);
      }
    }
  });

  window.addEventListener('pointerup', (e) => {
    dragStartPos = null;
    lastDragSample = null;
    if (!isTauriRuntime && (e.button === 0 || e.button === 2)) {
      scene.triggerMouseUp(e.button === 2 ? 'right' : 'left');
    }
  });

  const margin = 8;
  let menuAnchor = { x: 0, y: 0 };
  const positionMenu = () => {
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(margin, Math.min(menuAnchor.x, window.innerWidth - width - margin))}px`;
    menu.style.top = `${Math.max(margin, Math.min(menuAnchor.y, window.innerHeight - height - margin))}px`;
  };
  const showMenu = (x: number, y: number) => {
    menuAnchor = { x, y };
    menu.classList.remove('hidden');
    stageHost.setAttribute('aria-expanded', 'true');
    menu.scrollTop = 0;
    positionMenu();
    menuItems[0].focus({ preventScroll: true });
  };
  const closeMenu = (restoreFocus = false) => {
    if (menu.classList.contains('hidden')) return;
    menu.classList.add('hidden');
    stageHost.setAttribute('aria-expanded', 'false');
    if (restoreFocus) stageHost.focus({ preventScroll: true });
  };

  type NativeMenu = {
    language: Language;
    menu: Menu;
    clickThrough: CheckMenuItem;
    resources: Resource[];
  };
  let nativeMenu: NativeMenu | undefined;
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

  const createNativeMenu = async (locale: Language): Promise<NativeMenu> => {
    const { CheckMenuItem, Menu, MenuItem, Submenu } = await import('@tauri-apps/api/menu');
    const label = createDesktopTranslator(locale);
    const resources: Resource[] = [];
    const track = <T extends Resource>(resource: T): T => {
      resources.push(resource);
      return resource;
    };
    const item = async (key: string, action: () => Promise<void>) =>
      track(await MenuItem.new({ text: label(key), action: () => void runAction(action) }));

    try {
      const settingsItem = await item('openSettings', openSettings);
      const presetItems = [];
      for (const { presetId } of BUILTIN_PRESETS) {
        presetItems.push(await item(presetId, () => applyPresetById(presetId)));
      }
      const skins = track(await Submenu.new({ text: label('skin'), items: presetItems }));
      const workshop = await item('workshop', openWorkshop);
      const clickThrough = track(await CheckMenuItem.new({
        text: label('clickThrough'),
        action: () => void runAction(toggleClickThrough),
      }));
      const menu = track(await Menu.new({
        items: [settingsItem, skins, workshop, { item: 'Separator' }, clickThrough],
      }));
      return { language: locale, menu, clickThrough, resources };
    } catch (error) {
      await releaseResources(resources);
      throw error;
    }
  };

  const openContextMenu = (x: number, y: number) => {
    if (!isTauriRuntime) {
      showMenu(x, y);
      return;
    }
    const request = ++nativePopupRequest;
    nativePopup = nativePopup.then(async () => {
      const locale = language;
      if (request !== nativePopupRequest) return;
      if (nativeMenu?.language !== locale) {
        if (nativeMenu) await releaseResources(nativeMenu.resources);
        nativeMenu = undefined;
        nativeMenu = await createNativeMenu(locale);
      }
      await nativeMenu.clickThrough.setChecked(settings.clickThrough);
      if (request !== nativePopupRequest) return;
      if (locale !== language) {
        openContextMenu(x, y);
        return;
      }
      await nativeMenu.menu.popup(new LogicalPosition(x, y));
    }).catch((error) => {
      if (request === nativePopupRequest) {
        console.error(error);
        actionError.textContent = translate('actionError');
        actionError.hidden = false;
      }
    });
  };

  window.addEventListener('languagechange', () => {
    syncPresentation();
    if (!menu.classList.contains('hidden')) positionMenu();
  });

  window.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || webBar.contains(e.target as Node) || permissionPill.contains(e.target as Node)) return;
    e.preventDefault();
    openContextMenu(e.clientX, e.clientY);
  });
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  stageHost.addEventListener('keydown', (e) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    e.preventDefault();
    const { left, top } = stageHost.getBoundingClientRect();
    openContextMenu(left + margin, top + margin);
  });
  window.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target as Node)) closeMenu();
  });
  window.addEventListener('blur', () => closeMenu(true));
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

  function nextCamera() {
    const index = CAMERA_CYCLE.indexOf(settings.cameraPreset);
    return applyPreferences({ cameraPreset: CAMERA_CYCLE[(index + 1) % CAMERA_CYCLE.length] });
  }

  for (const button of soundButtons) {
    button.addEventListener('click', () => {
      if (menu.contains(button)) closeMenu(true);
      void runAction(toggleSound);
    });
  }

  const actions: Record<string, () => Promise<void>> = {
    'open-settings': openSettings,
    'open-workshop': openWorkshop,
    'toggle-render-mode': toggleRenderMode,
    'toggle-posture': togglePosture,
    'toggle-click-through': toggleClickThrough,
    'camera-next': nextCamera,
    'preset-baked': () => applyPresetById('baked-egg-official'),
    'preset-fresh': () => applyPresetById('classic-fresh-taenggeu'),
  };
  for (const button of menuItems) {
    const action = actions[button.dataset.action ?? ''];
    if (!action) continue;
    button.addEventListener('click', () => {
      closeMenu(true);
      void runAction(action);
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
