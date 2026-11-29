import '../style.css';
import { TaenggeuScene } from '../engine/scene/TaenggeuScene';
import {
  exportWorkshopPresetBytes,
  getSettings,
  importWorkshopPackBytes,
  isTauriRuntime,
  listWorkshopPacks,
  updateAppearance,
} from '../platform/bridge';
import { BUILTIN_PARTS, BUILTIN_PRESETS, SLOT_LABELS } from '../workshop/catalog';
import type {
  CameraPresetId,
  KeyboardLayoutId,
  PetAnimationState,
  WorkshopSlotId,
  WorkshopSlotSelection,
} from '../state/types';

function slotToKey(slot: WorkshopSlotId): keyof WorkshopSlotSelection {
  switch (slot) {
    case 'body_finish':
      return 'bodyFinish';
    case 'desk_decor':
      return 'deskDecor';
    default:
      return slot;
  }
}

async function bootstrapWorkshop(): Promise<void> {
  const canvasHost = document.getElementById('ws-canvas-host') as HTMLDivElement;
  const presetList = document.getElementById('ws-preset-list') as HTMLDivElement;
  const slotGroups = document.getElementById('ws-slot-groups') as HTMLDivElement;
  const inspector = document.getElementById('ws-inspector') as HTMLDivElement;
  const installedList = document.getElementById('ws-installed-packs') as HTMLDivElement;
  const notice = document.getElementById('ws-pack-notice') as HTMLDivElement;
  const kbSelect = document.getElementById('ws-kb-layout') as HTMLSelectElement;
  const camSelect = document.getElementById('ws-cam-preset') as HTMLSelectElement;
  const stagePanel = document.querySelector('.ws-stage-panel') as HTMLDivElement;

  const scene = new TaenggeuScene(canvasHost, { orbit: true });
  let draft = await getSettings();
  kbSelect.value = draft.keyboardLayout;
  camSelect.value = draft.cameraPreset;

  const refreshStage = () => {
    renderPresets();
    renderSlots();
    renderInspector();
    return scene.applySettings(draft);
  };

  const renderPresets = () => {
    presetList.innerHTML = '';
    for (const p of BUILTIN_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ws-choice-btn ${draft.activePreset === p.presetId ? 'active' : ''}`;
      btn.innerHTML = `<div>${p.name}</div><small style="color:#78716c;font-weight:400">${p.description}</small>`;
      btn.addEventListener('click', async () => {
        draft.activePreset = p.presetId;
        draft.bodyVariant = p.bodyVariant;
        draft.slots = { ...p.slots };
        draft.tints = {};
        await refreshStage();
      });
      presetList.appendChild(btn);
    }
  };

  const renderSlots = () => {
    slotGroups.innerHTML = '';
    (Object.keys(SLOT_LABELS) as WorkshopSlotId[]).forEach((slot) => {
      const card = document.createElement('div');
      card.className = 'ws-slot-card';
      const title = document.createElement('div');
      title.className = 'ws-slot-card-title';
      title.textContent = SLOT_LABELS[slot];
      card.appendChild(title);

      const opts = document.createElement('div');
      opts.className = 'ws-slot-options';
      const key = slotToKey(slot);
      const currentVal = draft.slots[key];

      const allowNone = slot !== 'body_finish' && slot !== 'face' && slot !== 'keyboard';
      if (allowNone) {
        const noneBtn = document.createElement('button');
        noneBtn.type = 'button';
        noneBtn.className = `ws-chip ${currentVal === null ? 'active' : ''}`;
        noneBtn.textContent = '无';
        noneBtn.addEventListener('click', async () => {
          draft.slots[key] = null;
          draft.activePreset = 'custom';
          await refreshStage();
        });
        opts.appendChild(noneBtn);
      }

      for (const part of BUILTIN_PARTS.filter((x) => x.slot === slot)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ws-chip ${currentVal === part.partId ? 'active' : ''}`;
        btn.textContent = part.displayName;
        btn.addEventListener('click', async () => {
          draft.slots[key] = part.partId;
          draft.activePreset = 'custom';
          await refreshStage();
        });
        opts.appendChild(btn);
      }

      card.appendChild(opts);
      slotGroups.appendChild(card);
    });
  };

  const renderInspector = () => {
    inspector.innerHTML = '';
    const activeIds = Object.values(draft.slots).filter((v): v is string => Boolean(v));
    const activeParts = BUILTIN_PARTS.filter((p) => activeIds.includes(p.partId));
    for (const part of activeParts) {
      if (!part.tintChannels?.length) continue;
      for (const ch of part.tintChannels) {
        const row = document.createElement('div');
        row.className = 'ws-field';
        const lbl = document.createElement('label');
        lbl.textContent = `${part.displayName} · ${ch.label}`;
        const picker = document.createElement('input');
        picker.type = 'color';
        picker.value = draft.tints[part.partId]?.[ch.id] ?? ch.defaultHex;
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'ws-reset-tint';
        reset.textContent = '恢复默认色';
        reset.disabled = picker.value === ch.defaultHex;
        picker.addEventListener('input', () => {
          draft.tints[part.partId] = {
            ...(draft.tints[part.partId] ?? {}),
            [ch.id]: picker.value,
          };
          reset.disabled = picker.value === ch.defaultHex;
          scene.applyTints(draft);
        });
        reset.addEventListener('click', () => {
          const tints = draft.tints[part.partId];
          if (tints) {
            delete tints[ch.id];
            if (!Object.keys(tints).length) delete draft.tints[part.partId];
          }
          picker.value = ch.defaultHex;
          reset.disabled = true;
          scene.applyTints(draft);
        });
        picker.id = `tint-${part.partId}-${ch.id}`;
        lbl.htmlFor = picker.id;
        row.append(lbl, picker, reset);
        inspector.appendChild(row);
      }
    }
    if (!inspector.children.length) {
      inspector.textContent = '当前所选部件无额外染色通道。';
    }
  };

  const renderInstalledPacks = async () => {
    const packs = await listWorkshopPacks();
    installedList.innerHTML = '';
    if (!packs.length) {
      installedList.textContent = isTauriRuntime
        ? '尚未导入外部 .taengpack 创意包。'
        : '网页预览模式下展示内置官方预设与工坊部件。';
      return;
    }
    for (const pack of packs) {
      const item = document.createElement('div');
      item.className = 'ws-slot-card';
      item.innerHTML = `<strong>${pack.manifest.name}</strong> <small>v${pack.manifest.version}</small><div style="color:#78716c">${pack.manifest.parts.length} 个部件</div>`;
      installedList.appendChild(item);
    }
  };

  document.querySelectorAll<HTMLButtonElement>('[data-ws-state]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document
        .querySelectorAll('[data-ws-state]')
        .forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const s = btn.dataset.wsState as PetAnimationState;
      scene.setForcedPreview(s === 'idle' ? null : s);
      if (s === 'typing') scene.triggerKeyDown(0x41);
      if (s === 'petting') scene.triggerDirectPet();
    });
  });

  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
      (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [contenteditable]')) ||
      (event.target instanceof HTMLButtonElement && (event.key === ' ' || event.key === 'Enter'))) return;
    scene.triggerKeyDown(event.keyCode);
  });

  document.getElementById('ws-bg-toggle')?.addEventListener('click', () => {
    stagePanel.classList.toggle('dark');
  });

  kbSelect.addEventListener('change', async () => {
    draft.keyboardLayout = kbSelect.value as KeyboardLayoutId;
    await refreshStage();
  });

  camSelect.addEventListener('change', async () => {
    draft.cameraPreset = camSelect.value as CameraPresetId;
    await refreshStage();
  });

  document.getElementById('ws-apply-btn')?.addEventListener('click', async () => {
    draft = await updateAppearance({
      activePreset: draft.activePreset,
      bodyVariant: draft.bodyVariant,
      slots: draft.slots,
      tints: draft.tints,
      keyboardLayout: draft.keyboardLayout,
      cameraPreset: draft.cameraPreset,
    });
    notice.textContent = isTauriRuntime
      ? '✅ 已应用到桌面悬浮泰蛋并保存到本地配置！'
      : '✅ 已同步到网页预览主页面（可通过浏览器多标签页实时联动）！';
  });

  const importInput = document.getElementById('ws-import-input') as HTMLInputElement;
  document.getElementById('ws-import-btn')?.addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const res = await importWorkshopPackBytes(Array.from(buf));
      notice.textContent = `✅ 已安全导入工坊包：${res.manifest.name} (v${res.manifest.version})`;
      await renderInstalledPacks();
    } catch (err) {
      notice.textContent = `❌ ${String(err)}`;
    }
    importInput.value = '';
  });

  document.getElementById('ws-export-btn')?.addEventListener('click', async () => {
    const presetPayload = JSON.stringify(
      {
        presetId: `custom-${Date.now()}`,
        name: '我的泰蛋穿搭方案',
        bodyVariant: draft.bodyVariant,
        slots: draft.slots,
        tints: draft.tints,
      },
      null,
      2,
    );
    const bytes = await exportWorkshopPresetBytes({
      presetJson: presetPayload,
      packId: `taenggeu.custom-${Date.now()}`,
      name: '我的泰蛋穿搭方案',
    });
    const blob = bytes
      ? new Blob([new Uint8Array(bytes)], { type: 'application/zip' })
      : new Blob([presetPayload], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = bytes ? 'taenggeu-outfit.taengpack' : 'taenggeu-outfit.preset.json';
    a.click();
    URL.revokeObjectURL(a.href);
    notice.textContent = bytes
      ? '📦 已导出为 taenggeu-outfit.taengpack 分享包'
      : '📄 网页预览已导出为 taenggeu-outfit.preset.json 预设文件';
  });

  await refreshStage();
  await renderInstalledPacks();
  window.addEventListener('resize', () => scene.resize());
}

void bootstrapWorkshop();
