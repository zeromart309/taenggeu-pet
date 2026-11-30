import '../style.css';
import { createStage } from '../engine/createStage';
import type { TaenggeuStage } from '../engine/stage';
import {
  getPermissionStatus,
  getSettings,
  isTauriRuntime,
  openWorkshop,
  requestInputPermission,
  saveWindowPosition,
  setClickThrough,
  startWindowDrag,
  subscribeRuntimeEvents,
  updateAppearance,
} from '../platform/bridge';
import { BUILTIN_PRESETS } from '../workshop/catalog';
import type {
  CameraPresetId,
  PermissionStatus,
  PetAnimationState,
  PostureId,
  RenderModeId,
} from '../state/types';

const CAMERA_CYCLE: CameraPresetId[] = ['classic-desk', 'front-closeup', 'top-down', 'corner-peek'];
const POSTURE_CYCLE: PostureId[] = ['standing', 'sitting', 'auto'];

function nextPosture(cur: PostureId | undefined): PostureId {
  const idx = POSTURE_CYCLE.indexOf(cur ?? 'standing');
  return POSTURE_CYCLE[(idx + 1) % POSTURE_CYCLE.length];
}

function postureButtonText(posture: PostureId | undefined): string {
  if (posture === 'sitting') return '姿态：坐姿';
  if (posture === 'auto') return '姿态：自动';
  return '姿态：站姿';
}

function renderModeButtonText(mode: RenderModeId | undefined): string {
  return mode === '3d' ? '画面：3D' : '画面：2.5D';
}

async function bootstrap(): Promise<void> {
  const stageHost = document.getElementById('pet-stage-host') as HTMLDivElement;
  const webBar = document.getElementById('web-preview-bar') as HTMLDivElement;
  const permissionPill = document.getElementById('permission-pill') as HTMLDivElement;
  const btnGrant = document.getElementById('btn-grant-permission') as HTMLButtonElement;
  const btnDismiss = document.getElementById('btn-dismiss-permission') as HTMLButtonElement;
  const statusBadge = document.getElementById('status-badge') as HTMLDivElement;
  const menu = document.getElementById('context-menu') as HTMLDivElement;

  if (!isTauriRuntime) {
    document.body.classList.add('web-preview-mode');
    webBar.classList.remove('hidden');
  }

  let settings = await getSettings();
  const syncStageHost = () => {
    stageHost.style.opacity = String(settings.opacity);
    if (!isTauriRuntime) stageHost.style.setProperty('--pet-scale', String(settings.scale));
  };
  syncStageHost();
  const pressedVks = new Set<number>();
  let privacyActive = false;
  let forcedPreview: PetAnimationState | null = null;
  let activeRenderMode: RenderModeId = settings.renderMode === '3d' ? '3d' : '2.5d';
  let stageSeq = 0;
  let scene: TaenggeuStage = await createStage(activeRenderMode, stageHost, {
    orbit: !isTauriRuntime,
  });
  await scene.applySettings(settings);
  scene.setDeskScale(settings.keyboardScale, settings.mouseScale);

  const ensureRenderMode = async (mode: RenderModeId): Promise<void> => {
    const normalized: RenderModeId = mode === '3d' ? '3d' : '2.5d';
    if (normalized === activeRenderMode) return;
    const seq = ++stageSeq;
    activeRenderMode = normalized;
    scene.dispose();
    stageHost.innerHTML = '';
    const nextStage = await createStage(normalized, stageHost, {
      orbit: !isTauriRuntime,
    });
    if (seq !== stageSeq) {
      nextStage.dispose();
      return;
    }
    scene = nextStage;
    scene.setPrivacy(privacyActive);
    scene.setForcedPreview(forcedPreview);
    await scene.applySettings(settings);
    scene.setDeskScale(settings.keyboardScale, settings.mouseScale);
  };

  let dismissedPermission = false;
  const updatePermissionBanner = (status: PermissionStatus) => {
    if (isTauriRuntime && settings.globalInputEnabled && !status.ready && !dismissedPermission) {
      permissionPill.classList.remove('hidden');
    } else {
      permissionPill.classList.add('hidden');
    }
  };

  const initialPerms = await getPermissionStatus();
  updatePermissionBanner(initialPerms);

  btnGrant.addEventListener('click', async () => {
    const updated = await requestInputPermission('input_monitoring');
    updatePermissionBanner(updated);
  });

  btnDismiss.addEventListener('click', () => {
    dismissedPermission = true;
    permissionPill.classList.add('hidden');
  });

  const applyPresetById = async (presetId: string) => {
    const preset = BUILTIN_PRESETS.find((p) => p.presetId === presetId) ?? BUILTIN_PRESETS[0];
    settings = await updateAppearance({
      activePreset: preset.presetId,
      bodyVariant: preset.bodyVariant,
      slots: { ...preset.slots },
      tints: {},
      keyboardLayout: settings.keyboardLayout,
      renderMode: settings.renderMode,
      cameraPreset: settings.cameraPreset,
      keyboardScale: settings.keyboardScale,
      mouseScale: settings.mouseScale,
    });
    await scene.applySettings(settings);
    scene.setDeskScale(settings.keyboardScale, settings.mouseScale);
  };

  let syncWebPostureBtn = () => {};
  let syncWebRenderBtn = () => {};
  if (!isTauriRuntime) {
    let previewSleep = false;
    const renderBtn = document.getElementById('web-render-btn') as HTMLButtonElement | null;
    const postureBtn = document.getElementById('web-posture-btn') as HTMLButtonElement | null;
    const privBtn = document.getElementById('web-privacy-btn') as HTMLButtonElement;
    const sleepBtn = document.getElementById('web-sleep-btn') as HTMLButtonElement;
    syncWebRenderBtn = () => {
      if (!renderBtn) return;
      const cur: RenderModeId = settings.renderMode === '3d' ? '3d' : '2.5d';
      renderBtn.classList.toggle('active', cur === '3d');
      renderBtn.textContent = renderModeButtonText(cur);
    };
    syncWebPostureBtn = () => {
      if (!postureBtn) return;
      const cur = settings.posture ?? 'standing';
      postureBtn.classList.toggle('active', cur !== 'standing');
      postureBtn.textContent = postureButtonText(cur);
    };
    syncWebRenderBtn();
    syncWebPostureBtn();

    renderBtn?.addEventListener('click', async () => {
      const nextMode: RenderModeId = settings.renderMode === '3d' ? '2.5d' : '3d';
      settings = await updateAppearance({
        activePreset: settings.activePreset,
        bodyVariant: settings.bodyVariant,
        posture: settings.posture,
        slots: settings.slots,
        tints: settings.tints,
        keyboardLayout: settings.keyboardLayout,
        renderMode: nextMode,
        cameraPreset: settings.cameraPreset,
        keyboardScale: settings.keyboardScale,
        mouseScale: settings.mouseScale,
      });
      syncWebRenderBtn();
      await ensureRenderMode(nextMode);
    });

    postureBtn?.addEventListener('click', async () => {
      const next = nextPosture(settings.posture);
      settings = await updateAppearance({
        activePreset: settings.activePreset,
        bodyVariant: settings.bodyVariant,
        posture: next,
        slots: settings.slots,
        tints: settings.tints,
        keyboardLayout: settings.keyboardLayout,
        renderMode: settings.renderMode,
        cameraPreset: settings.cameraPreset,
        keyboardScale: settings.keyboardScale,
        mouseScale: settings.mouseScale,
      });
      syncWebPostureBtn();
      scene.setPosture(next);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-web-preset]').forEach((btn) => {
      btn.addEventListener('click', () => void applyPresetById(btn.dataset.webPreset!));
    });
    privBtn?.addEventListener('click', () => {
      setPrivacy(!privacyActive);
      privBtn.classList.toggle('active', privacyActive);
    });
    sleepBtn?.addEventListener('click', () => {
      previewSleep = !previewSleep;
      sleepBtn.classList.toggle('active', previewSleep);
      scene.setPowerSave(previewSleep);
    });
  }

  function setPrivacy(active: boolean): void {
    privacyActive = active;
    if (active) pressedVks.clear();
    scene.setPrivacy(active);
  }

  await subscribeRuntimeEvents({
    onSettings: async (next) => {
      settings = next;
      syncStageHost();
      await ensureRenderMode(next.renderMode ?? '2.5d');
      await scene.applySettings(settings);
      scene.setDeskScale(settings.keyboardScale, settings.mouseScale);
      syncWebRenderBtn();
      syncWebPostureBtn();
      const perms = await getPermissionStatus();
      updatePermissionBanner(perms);
    },
    onPermissionStatus: (perms) => updatePermissionBanner(perms),
    onInput: (input) => {
      if (input.kind === 'keyDown') {
        if (privacyActive || forcedPreview === 'privacy') return;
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
      if (active) {
        statusBadge.textContent = '密码防偷窥捂眼中';
        statusBadge.classList.remove('hidden');
      } else {
        statusBadge.classList.add('hidden');
      }
    },
    onPowerSave: (payload) => {
      scene.setPowerSave(payload.active);
      if (payload.active) {
        statusBadge.textContent = `💤 全屏节能中 (${payload.reason ?? 'Fullscreen'})`;
        statusBadge.classList.remove('hidden');
      } else {
        statusBadge.classList.add('hidden');
      }
    },
    onPreviewState: (stateName) => {
      const s = stateName as PetAnimationState;
      forcedPreview = s === 'idle' ? null : s;
      if (forcedPreview === 'privacy') pressedVks.clear();
      scene.setForcedPreview(forcedPreview);
    },
  });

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
      scene.triggerMouseWheel(e.deltaY);
    }, { passive: true });
  }

  // Direct local interaction: left click pets Taenggeu; in Tauri drag repositions window
  let dragStartPos: { x: number; y: number } | null = null;
  let lastDragSample: { x: number; y: number; t: number } | null = null;
  let dragVelocity = { vx: 0, vy: 0 };

  stageHost.addEventListener('pointerdown', (e) => {
    menu.classList.add('hidden');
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

  stageHost.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    menu.style.left = `${Math.min(e.clientX, window.innerWidth - 205)}px`;
    menu.style.top = `${Math.min(e.clientY, window.innerHeight - 230)}px`;
    menu.classList.remove('hidden');
  });

  window.addEventListener('click', (e) => {
    if (!menu.contains(e.target as Node)) {
      menu.classList.add('hidden');
    }
  });

  menu.querySelector('[data-sound-toggle]')?.addEventListener('click', () => menu.classList.add('hidden'));

  menu.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.action;
      menu.classList.add('hidden');
      if (action === 'open-workshop') {
        await openWorkshop();
      } else if (action === 'toggle-render-mode') {
        const nextMode: RenderModeId = settings.renderMode === '3d' ? '2.5d' : '3d';
        settings = await updateAppearance({
          activePreset: settings.activePreset,
          bodyVariant: settings.bodyVariant,
          posture: settings.posture,
          slots: settings.slots,
          tints: settings.tints,
          keyboardLayout: settings.keyboardLayout,
          renderMode: nextMode,
          cameraPreset: settings.cameraPreset,
          keyboardScale: settings.keyboardScale,
          mouseScale: settings.mouseScale,
        });
        syncWebRenderBtn();
        await ensureRenderMode(nextMode);
      } else if (action === 'toggle-click-through') {
        await setClickThrough(!settings.clickThrough);
      } else if (action === 'toggle-posture') {
        const next = nextPosture(settings.posture);
        settings = await updateAppearance({
          activePreset: settings.activePreset,
          bodyVariant: settings.bodyVariant,
          posture: next,
          slots: settings.slots,
          tints: settings.tints,
          keyboardLayout: settings.keyboardLayout,
          renderMode: settings.renderMode,
          cameraPreset: settings.cameraPreset,
          keyboardScale: settings.keyboardScale,
          mouseScale: settings.mouseScale,
        });
        syncWebPostureBtn();
        scene.setPosture(next);
      } else if (action === 'camera-next') {
        const idx = CAMERA_CYCLE.indexOf(settings.cameraPreset);
        const nextCam = CAMERA_CYCLE[(idx + 1) % CAMERA_CYCLE.length];
        settings = await updateAppearance({
          activePreset: settings.activePreset,
          bodyVariant: settings.bodyVariant,
          slots: settings.slots,
          tints: settings.tints,
          keyboardLayout: settings.keyboardLayout,
          renderMode: settings.renderMode,
          cameraPreset: nextCam,
          keyboardScale: settings.keyboardScale,
          mouseScale: settings.mouseScale,
        });
        await scene.applySettings(settings);
        scene.setDeskScale(settings.keyboardScale, settings.mouseScale);
      } else if (action === 'preset-baked') {
        await applyPresetById('baked-egg-official');
      } else if (action === 'preset-fresh') {
        await applyPresetById('classic-fresh-taenggeu');
      }
    });
  });

  window.addEventListener('resize', () => scene.resize());
}

void bootstrap();
