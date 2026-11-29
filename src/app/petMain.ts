import '../style.css';
import { TaenggeuScene } from '../engine/scene/TaenggeuScene';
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
} from '../state/types';

const CAMERA_CYCLE: CameraPresetId[] = ['classic-desk', 'front-closeup', 'top-down', 'corner-peek'];

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('pet-canvas-3d') as HTMLCanvasElement;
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

  const scene = new TaenggeuScene(document.body, { canvas, orbit: !isTauriRuntime });

  let settings = await getSettings();
  await scene.applySettings(settings);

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
      cameraPreset: settings.cameraPreset,
    });
    await scene.applySettings(settings);
  };

  if (!isTauriRuntime) {
    let previewPrivacy = false;
    let previewSleep = false;
    const privBtn = document.getElementById('web-privacy-btn') as HTMLButtonElement;
    const sleepBtn = document.getElementById('web-sleep-btn') as HTMLButtonElement;

    document.querySelectorAll<HTMLButtonElement>('[data-web-preset]').forEach((btn) => {
      btn.addEventListener('click', () => void applyPresetById(btn.dataset.webPreset!));
    });
    privBtn?.addEventListener('click', () => {
      previewPrivacy = !previewPrivacy;
      privBtn.classList.toggle('active', previewPrivacy);
      scene.setPrivacy(previewPrivacy);
    });
    sleepBtn?.addEventListener('click', () => {
      previewSleep = !previewSleep;
      sleepBtn.classList.toggle('active', previewSleep);
      scene.setPowerSave(previewSleep);
    });
  }

  await subscribeRuntimeEvents({
    onSettings: async (next) => {
      settings = next;
      await scene.applySettings(settings);
      const perms = await getPermissionStatus();
      updatePermissionBanner(perms);
    },
    onPermissionStatus: (perms) => updatePermissionBanner(perms),
    onInput: (input) => {
      if (input.kind === 'keyDown') {
        scene.triggerKeyDown(input.vk);
      } else if (input.kind === 'mouseMove') {
        scene.triggerMouseMove(input.nx, input.ny);
      } else if (input.kind === 'mouseDown') {
        scene.triggerMouseClick();
      } else if (input.kind === 'privacyTyping') {
        scene.setPrivacy(true);
      }
    },
    onPrivacy: (active) => {
      scene.setPrivacy(active);
      if (active) {
        statusBadge.textContent = '🔒 密码防偷窥捂眼中';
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
      scene.setForcedPreview(s === 'idle' ? null : s);
    },
  });

  // Direct local interaction: left click pets Taenggeu; in Tauri drag repositions window
  let dragStartPos: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    menu.classList.add('hidden');
    if (e.button !== 0) return;
    dragStartPos = { x: e.clientX, y: e.clientY };
    scene.triggerDirectPet();
  });

  canvas.addEventListener('pointermove', async (e) => {
    if (!dragStartPos || !isTauriRuntime) return;
    const dist = Math.hypot(e.clientX - dragStartPos.x, e.clientY - dragStartPos.y);
    if (dist > 5) {
      dragStartPos = null;
      canvas.classList.add('dragging');
      scene.setDragging(true);
      const pos = await startWindowDrag();
      canvas.classList.remove('dragging');
      scene.setDragging(false);
      if (pos) {
        await saveWindowPosition(pos.x, pos.y);
      }
    }
  });

  window.addEventListener('pointerup', () => {
    dragStartPos = null;
  });

  canvas.addEventListener('contextmenu', (e) => {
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
      } else if (action === 'toggle-click-through') {
        await setClickThrough(!settings.clickThrough);
      } else if (action === 'camera-next') {
        const idx = CAMERA_CYCLE.indexOf(settings.cameraPreset);
        const nextCam = CAMERA_CYCLE[(idx + 1) % CAMERA_CYCLE.length];
        settings = await updateAppearance({
          activePreset: settings.activePreset,
          bodyVariant: settings.bodyVariant,
          slots: settings.slots,
          tints: settings.tints,
          keyboardLayout: settings.keyboardLayout,
          cameraPreset: nextCam,
        });
        await scene.applySettings(settings);
      } else if (action === 'preset-baked') {
        await applyPresetById('baked-egg-official');
      } else if (action === 'preset-giant') {
        await applyPresetById('giant-30cm-taenggeu');
      } else if (action === 'preset-fresh') {
        await applyPresetById('classic-fresh-taenggeu');
      }
    });
  });

  window.addEventListener('resize', () => scene.resize());
}

void bootstrap();
