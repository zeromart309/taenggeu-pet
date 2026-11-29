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
import {
  BUILTIN_PARTS,
  BUILTIN_PRESETS,
  SLOT_LABELS,
  SLOT_SHORT_LABELS,
} from '../workshop/catalog';
import type {
  AppSettings,
  BodyVariantId,
  CameraPresetId,
  KeyboardLayoutId,
  PetAnimationState,
  WorkshopSlotId,
  WorkshopSlotSelection,
} from '../state/types';

interface CustomPreset {
  presetId: string;
  name: string;
  bodyVariant: BodyVariantId;
  slots: WorkshopSlotSelection;
  tints: Record<string, Record<string, string>>;
}

const CUSTOM_PRESETS_KEY = 'taenggeu-workshop.custom-presets.v1';
const THEME_KEY = 'taenggeu-workshop.theme.v1';
const SIM_TYPING_VKS = [0x41, 0x4a, 0x53, 0x4b, 0x44, 0x4c, 0x46, 0x20];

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

function cloneSettings(s: AppSettings): AppSettings {
  return {
    ...s,
    slots: { ...s.slots },
    tints: Object.fromEntries(
      Object.entries(s.tints ?? {}).map(([partId, channels]) => [partId, { ...channels }]),
    ),
  };
}

function appearanceFingerprint(s: AppSettings): string {
  const sortedTints = Object.keys(s.tints ?? {})
    .sort()
    .reduce<Record<string, Record<string, string>>>((acc, partId) => {
      const ch = s.tints[partId];
      if (ch && Object.keys(ch).length) {
        acc[partId] = Object.keys(ch)
          .sort()
          .reduce<Record<string, string>>((cAcc, k) => {
            cAcc[k] = ch[k].toLowerCase();
            return cAcc;
          }, {});
      }
      return acc;
    }, {});
  return JSON.stringify({
    activePreset: s.activePreset,
    bodyVariant: s.bodyVariant,
    slots: s.slots,
    tints: sortedTints,
    keyboardLayout: s.keyboardLayout,
    cameraPreset: s.cameraPreset,
  });
}

function loadCustomPresets(): CustomPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomPresets(list: CustomPreset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function bootstrapWorkshop(): Promise<void> {
  const canvasHost = document.getElementById('ws-canvas-host') as HTMLDivElement;
  const presetList = document.getElementById('ws-preset-list') as HTMLDivElement;
  const slotTabs = document.getElementById('ws-slot-tabs') as HTMLDivElement;
  const slotPanel = document.getElementById('ws-slot-panel') as HTMLDivElement;
  const outfitSummary = document.getElementById('ws-outfit-summary') as HTMLDivElement;
  const equippedCount = document.getElementById('ws-equipped-count') as HTMLSpanElement;
  const inspector = document.getElementById('ws-inspector') as HTMLDivElement;
  const resetAllTintsBtn = document.getElementById('ws-reset-all-tints') as HTMLButtonElement;
  const installedList = document.getElementById('ws-installed-packs') as HTMLDivElement;
  const notice = document.getElementById('ws-pack-notice') as HTMLDivElement;
  const kbSelect = document.getElementById('ws-kb-layout') as HTMLSelectElement;
  const camSelect = document.getElementById('ws-cam-preset') as HTMLSelectElement;
  const stagePanel = document.querySelector('.ws-stage-panel') as HTMLDivElement;
  const dirtyPill = document.getElementById('ws-dirty-pill') as HTMLSpanElement;
  const revertBtn = document.getElementById('ws-revert-btn') as HTMLButtonElement;
  const applyBtn = document.getElementById('ws-apply-btn') as HTMLButtonElement;
  const bgToggleBtn = document.getElementById('ws-bg-toggle') as HTMLButtonElement;
  const bgLabel = document.getElementById('ws-bg-label') as HTMLSpanElement;
  const autoRotateBtn = document.getElementById('ws-autorotate-btn') as HTMLButtonElement;
  const resetCamBtn = document.getElementById('ws-reset-cam-btn') as HTMLButtonElement;
  const simTypeBtn = document.getElementById('ws-sim-type-btn') as HTMLButtonElement;
  const savePresetToggle = document.getElementById('ws-save-preset-toggle') as HTMLButtonElement;
  const savePresetForm = document.getElementById('ws-save-preset-form') as HTMLFormElement;
  const savePresetInput = document.getElementById('ws-save-preset-input') as HTMLInputElement;
  const savePresetCancel = document.getElementById('ws-save-preset-cancel') as HTMLButtonElement;

  const scene = new TaenggeuScene(canvasHost, { orbit: true });
  let savedSnapshot = cloneSettings(await getSettings());
  let draft = cloneSettings(savedSnapshot);
  let customPresets = loadCustomPresets();
  let activeSlot: WorkshopSlotId = 'body_finish';
  let autoRotate = false;
  let simTimerIds: number[] = [];

  const applyTheme = (dark: boolean) => {
    document.body.dataset.theme = dark ? 'dark' : 'light';
    stagePanel.classList.toggle('dark', dark);
    bgToggleBtn.setAttribute('aria-pressed', String(dark));
    bgLabel.textContent = dark ? '浅色展台' : '深色展台';
    try {
      localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  };
  applyTheme(localStorage.getItem(THEME_KEY) === 'dark');

  const setNotice = (msg: string, tone: 'info' | 'success' | 'error' = 'info') => {
    notice.textContent = msg;
    notice.dataset.tone = tone;
  };

  const syncDirtyUi = () => {
    const dirty = appearanceFingerprint(draft) !== appearanceFingerprint(savedSnapshot);
    dirtyPill.classList.toggle('hidden', !dirty);
    revertBtn.classList.toggle('hidden', !dirty);
    applyBtn.classList.toggle('is-dirty', dirty);
  };

  const renderPresets = () => {
    presetList.innerHTML = '';
    for (const p of BUILTIN_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ws-choice-btn ${draft.activePreset === p.presetId ? 'active' : ''}`;
      btn.innerHTML = `<div class="ws-choice-title">${escapeHtml(p.name)}</div><small class="ws-choice-desc">${escapeHtml(p.description)}</small>`;
      btn.addEventListener('click', () => {
        draft.activePreset = p.presetId;
        draft.bodyVariant = p.bodyVariant;
        draft.slots = { ...p.slots };
        draft.tints = {};
        void refreshStage();
        setNotice(`已切换预设「${p.name}」`);
      });
      presetList.appendChild(btn);
    }

    for (const cp of customPresets) {
      const wrap = document.createElement('div');
      wrap.className = `ws-custom-preset ${draft.activePreset === cp.presetId ? 'active' : ''}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-custom-preset-apply';
      btn.innerHTML = `<span class="ws-choice-title">${escapeHtml(cp.name)}</span><span class="ws-custom-tag">${cp.bodyVariant === 'giant-30cm' ? '30cm' : '8cm'} · 自制</span>`;
      btn.addEventListener('click', () => {
        draft.activePreset = cp.presetId;
        draft.bodyVariant = cp.bodyVariant;
        draft.slots = { ...cp.slots };
        draft.tints = Object.fromEntries(
          Object.entries(cp.tints ?? {}).map(([k, v]) => [k, { ...v }]),
        );
        void refreshStage();
        setNotice(`已加载自制方案「${cp.name}」`);
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ws-custom-preset-del';
      del.title = `删除方案「${cp.name}」`;
      del.setAttribute('aria-label', `删除方案 ${cp.name}`);
      del.textContent = '×';
      del.addEventListener('click', () => {
        customPresets = customPresets.filter((item) => item.presetId !== cp.presetId);
        saveCustomPresets(customPresets);
        if (draft.activePreset === cp.presetId) draft.activePreset = 'custom';
        renderPresets();
        syncDirtyUi();
        setNotice(`已移除本地方案「${cp.name}」`);
      });
      wrap.append(btn, del);
      presetList.appendChild(wrap);
    }
  };

  const renderSlotTabs = () => {
    const slotIds = Object.keys(SLOT_LABELS) as WorkshopSlotId[];
    let nonEmpty = 0;
    for (const s of slotIds) {
      if (draft.slots[slotToKey(s)] !== null) nonEmpty++;
    }
    equippedCount.textContent = `已配 ${nonEmpty}/${slotIds.length}`;

    if (!slotTabs.children.length) {
      for (const slot of slotIds) {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.role = 'tab';
        tab.className = 'ws-slot-tab';
        tab.dataset.slot = slot;
        tab.innerHTML = `<span>${SLOT_SHORT_LABELS[slot]}</span><span class="ws-slot-dot" aria-hidden="true"></span>`;
        tab.addEventListener('click', () => {
          activeSlot = slot;
          renderSlotTabs();
          renderSlotPanel();
        });
        slotTabs.appendChild(tab);
      }
    }

    for (const el of Array.from(slotTabs.children)) {
      const tab = el as HTMLButtonElement;
      const slot = tab.dataset.slot as WorkshopSlotId;
      const isSelected = slot === activeSlot;
      const isEquipped = draft.slots[slotToKey(slot)] !== null;
      tab.classList.toggle('active', isSelected);
      tab.classList.toggle('has-item', isEquipped);
      tab.setAttribute('aria-selected', String(isSelected));
    }
  };

  const renderSlotPanel = () => {
    slotPanel.innerHTML = '';
    const header = document.createElement('div');
    header.className = 'ws-slot-panel-head';
    const title = document.createElement('span');
    title.className = 'ws-slot-panel-title';
    title.textContent = SLOT_LABELS[activeSlot];
    header.appendChild(title);

    if (activeSlot === 'body_finish') {
      const seg = document.createElement('div');
      seg.className = 'ws-variant-seg';
      for (const [id, label] of [
        ['regular', '8cm 常规'],
        ['giant-30cm', '30cm 圆胖'],
      ] as const) {
        const vBtn = document.createElement('button');
        vBtn.type = 'button';
        vBtn.className = `ws-seg-btn ${draft.bodyVariant === id ? 'active' : ''}`;
        vBtn.textContent = label;
        vBtn.addEventListener('click', () => {
          if (draft.bodyVariant === id) return;
          draft.bodyVariant = id;
          draft.activePreset = 'custom';
          void refreshStage();
        });
        seg.appendChild(vBtn);
      }
      header.appendChild(seg);
    }
    slotPanel.appendChild(header);

    const list = document.createElement('div');
    list.className = 'ws-part-list';
    const key = slotToKey(activeSlot);
    const currentVal = draft.slots[key];
    const allowNone = activeSlot !== 'body_finish' && activeSlot !== 'face' && activeSlot !== 'keyboard';

    if (allowNone) {
      const noneCard = document.createElement('button');
      noneCard.type = 'button';
      noneCard.className = `ws-part-card ${currentVal === null ? 'active' : ''}`;
      noneCard.innerHTML = `
        <span class="ws-part-swatch ws-part-swatch-none" aria-hidden="true"></span>
        <span class="ws-part-meta">
          <strong>卸下当前部件（无）</strong>
          <small>留空该插槽以展示裸装或搭配其他饰品</small>
        </span>
      `;
      noneCard.addEventListener('click', () => {
        draft.slots[key] = null;
        draft.activePreset = 'custom';
        void refreshStage();
      });
      list.appendChild(noneCard);
    }

    for (const part of BUILTIN_PARTS.filter((x) => x.slot === activeSlot)) {
      const activeTint = part.tintChannels?.[0]
        ? draft.tints[part.partId]?.[part.tintChannels[0].id] ?? part.previewHex
        : part.previewHex;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `ws-part-card ${currentVal === part.partId ? 'active' : ''}`;
      card.innerHTML = `
        <span class="ws-part-swatch" style="background:${activeTint ?? '#e7e2d8'}" aria-hidden="true"></span>
        <span class="ws-part-meta">
          <strong>${escapeHtml(part.displayName)}</strong>
          ${part.description ? `<small>${escapeHtml(part.description)}</small>` : ''}
        </span>
      `;
      card.addEventListener('click', () => {
        draft.slots[key] = part.partId;
        draft.activePreset = 'custom';
        void refreshStage();
      });
      list.appendChild(card);
    }

    slotPanel.appendChild(list);
  };

  const renderOutfitSummary = () => {
    outfitSummary.innerHTML = '';
    for (const slot of Object.keys(SLOT_LABELS) as WorkshopSlotId[]) {
      const partId = draft.slots[slotToKey(slot)];
      const part = partId ? BUILTIN_PARTS.find((p) => p.partId === partId) : null;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `ws-summary-chip ${slot === activeSlot ? 'is-current' : ''} ${part ? 'equipped' : 'empty'}`;
      chip.innerHTML = `<span class="ws-summary-k">${SLOT_SHORT_LABELS[slot]}</span><span class="ws-summary-v">${escapeHtml(part ? part.displayName : '无')}</span>`;
      chip.addEventListener('click', () => {
        activeSlot = slot;
        renderSlotTabs();
        renderSlotPanel();
        renderOutfitSummary();
      });
      outfitSummary.appendChild(chip);
    }
  };

  const syncResetAllState = () => {
    resetAllTintsBtn.disabled = Object.keys(draft.tints).length === 0;
  };

  const renderInspector = () => {
    inspector.innerHTML = '';
    const activeIds = Object.values(draft.slots).filter((v): v is string => Boolean(v));
    const activeParts = BUILTIN_PARTS.filter((p) => activeIds.includes(p.partId));

    for (const part of activeParts) {
      if (!part.tintChannels?.length) continue;
      for (const ch of part.tintChannels) {
        const currentHex = (draft.tints[part.partId]?.[ch.id] ?? ch.defaultHex).toLowerCase();
        const card = document.createElement('div');
        card.className = 'ws-tint-card';

        const top = document.createElement('div');
        top.className = 'ws-tint-top';

        const lbl = document.createElement('label');
        lbl.className = 'ws-tint-label';
        lbl.textContent = `${part.displayName} · ${ch.label}`;

        const controls = document.createElement('div');
        controls.className = 'ws-tint-controls';

        const hexCode = document.createElement('span');
        hexCode.className = 'ws-hex-code';
        hexCode.textContent = currentHex.toUpperCase();

        const picker = document.createElement('input');
        picker.type = 'color';
        picker.className = 'ws-color-input';
        picker.id = `tint-${part.partId}-${ch.id}`;
        picker.value = currentHex;
        lbl.htmlFor = picker.id;

        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'ws-reset-tint';
        reset.textContent = '还原';
        reset.disabled = currentHex === ch.defaultHex.toLowerCase();

        const swatchButtons: HTMLButtonElement[] = [];
        const applyChannelHex = (hex: string) => {
          const normalized = hex.toLowerCase();
          if (normalized === ch.defaultHex.toLowerCase()) {
            const partTints = draft.tints[part.partId];
            if (partTints) {
              delete partTints[ch.id];
              if (!Object.keys(partTints).length) delete draft.tints[part.partId];
            }
          } else {
            draft.tints[part.partId] = {
              ...(draft.tints[part.partId] ?? {}),
              [ch.id]: normalized,
            };
          }
          picker.value = normalized;
          hexCode.textContent = normalized.toUpperCase();
          reset.disabled = normalized === ch.defaultHex.toLowerCase();
          for (const sw of swatchButtons) {
            sw.classList.toggle('active', sw.dataset.hex === normalized);
          }
          syncResetAllState();
          syncDirtyUi();
          renderSlotPanel();
          scene.applyTints(draft);
        };

        picker.addEventListener('input', () => applyChannelHex(picker.value));
        reset.addEventListener('click', () => applyChannelHex(ch.defaultHex));

        controls.append(hexCode, picker, reset);
        top.append(lbl, controls);
        card.appendChild(top);

        if (ch.swatches?.length) {
          const swatchRow = document.createElement('div');
          swatchRow.className = 'ws-swatch-row';
          for (const sw of ch.swatches) {
            const sBtn = document.createElement('button');
            sBtn.type = 'button';
            sBtn.className = `ws-swatch ${sw.hex.toLowerCase() === currentHex ? 'active' : ''}`;
            sBtn.dataset.hex = sw.hex.toLowerCase();
            sBtn.style.background = sw.hex;
            sBtn.title = sw.name;
            sBtn.setAttribute('aria-label', `${part.displayName} ${sw.name}`);
            sBtn.addEventListener('click', () => applyChannelHex(sw.hex));
            swatchButtons.push(sBtn);
            swatchRow.appendChild(sBtn);
          }
          card.appendChild(swatchRow);
        }

        inspector.appendChild(card);
      }
    }

    if (!inspector.children.length) {
      const empty = document.createElement('div');
      empty.className = 'ws-empty-state';
      empty.textContent = '当前所选部件无额外染色通道，可切换蛋体、蛋壳或头饰解锁色板。';
      inspector.appendChild(empty);
    }
    syncResetAllState();
  };

  const refreshStage = () => {
    kbSelect.value = draft.keyboardLayout;
    camSelect.value = draft.cameraPreset;
    renderPresets();
    renderSlotTabs();
    renderSlotPanel();
    renderOutfitSummary();
    renderInspector();
    syncDirtyUi();
    return scene.applySettings(draft);
  };

  const renderInstalledPacks = async () => {
    const packs = await listWorkshopPacks();
    installedList.innerHTML = '';
    if (!packs.length) {
      installedList.textContent = isTauriRuntime
        ? '尚未导入外部 .taengpack 创意包，点击顶部按钮可导入验证。'
        : '网页预览模式下展示内置官方预设与工坊部件。';
      return;
    }
    for (const pack of packs) {
      const item = document.createElement('div');
      item.className = 'ws-pack-card';
      item.innerHTML = `<strong>${escapeHtml(pack.manifest.name)}</strong> <small>v${escapeHtml(pack.manifest.version)}</small><div>${pack.manifest.parts.length} 个部件</div>`;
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

  // Short click on 3D canvas triggers petting without interfering with OrbitControls drag
  let canvasDownPos: { x: number; y: number } | null = null;
  canvasHost.addEventListener('pointerdown', (e) => {
    if (e.button === 0) canvasDownPos = { x: e.clientX, y: e.clientY };
  });
  canvasHost.addEventListener('pointerup', (e) => {
    if (!canvasDownPos || e.button !== 0) return;
    const dist = Math.hypot(e.clientX - canvasDownPos.x, e.clientY - canvasDownPos.y);
    canvasDownPos = null;
    if (dist < 4) scene.triggerDirectPet();
  });

  window.addEventListener('keydown', (event) => {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing ||
      (event.target instanceof HTMLElement &&
        event.target.closest('input, select, textarea, [contenteditable]')) ||
      (event.target instanceof HTMLButtonElement && (event.key === ' ' || event.key === 'Enter'))
    ) {
      return;
    }
    scene.triggerKeyDown(event.keyCode);
  });

  bgToggleBtn.addEventListener('click', () => {
    applyTheme(document.body.dataset.theme !== 'dark');
  });

  autoRotateBtn.addEventListener('click', () => {
    autoRotate = !autoRotate;
    autoRotateBtn.setAttribute('aria-pressed', String(autoRotate));
    autoRotateBtn.classList.toggle('active', autoRotate);
    scene.setAutoRotate(autoRotate);
  });

  resetCamBtn.addEventListener('click', () => {
    scene.resetCameraView();
    setNotice('已回正 3D 展台默认视角');
  });

  simTypeBtn.addEventListener('click', () => {
    for (const id of simTimerIds) window.clearTimeout(id);
    simTimerIds = [];
    // Clear forced non-typing state so typing heat & happy expression preview visibly
    document.querySelectorAll('[data-ws-state]').forEach((b) => b.classList.remove('active'));
    document.querySelector('[data-ws-state="idle"]')?.classList.add('active');
    scene.setForcedPreview(null);
    SIM_TYPING_VKS.forEach((vk, idx) => {
      const id = window.setTimeout(() => scene.triggerKeyDown(vk), idx * 80);
      simTimerIds.push(id);
    });
    setNotice('正在试播连续敲键动作、键帽下沉与气泡粒子反馈');
  });

  resetAllTintsBtn.addEventListener('click', () => {
    draft.tints = {};
    scene.applyTints(draft);
    renderInspector();
    renderSlotPanel();
    syncDirtyUi();
    setNotice('已恢复全部部件默认配色');
  });

  revertBtn.addEventListener('click', () => {
    draft = cloneSettings(savedSnapshot);
    void refreshStage();
    setNotice('已还原到上次应用至桌面的配置');
  });

  savePresetToggle.addEventListener('click', () => {
    const opening = savePresetForm.classList.contains('hidden');
    savePresetForm.classList.toggle('hidden', !opening);
    if (opening) {
      savePresetInput.value = '';
      savePresetInput.focus();
    }
  });

  savePresetCancel.addEventListener('click', () => {
    savePresetForm.classList.add('hidden');
  });

  savePresetForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = savePresetInput.value.trim();
    if (!name) return;
    const preset: CustomPreset = {
      presetId: `custom-${Date.now()}`,
      name,
      bodyVariant: draft.bodyVariant,
      slots: { ...draft.slots },
      tints: Object.fromEntries(
        Object.entries(draft.tints ?? {}).map(([k, v]) => [k, { ...v }]),
      ),
    };
    customPresets = [preset, ...customPresets].slice(0, 12);
    saveCustomPresets(customPresets);
    draft.activePreset = preset.presetId;
    savePresetForm.classList.add('hidden');
    renderPresets();
    syncDirtyUi();
    setNotice(`已保存自制穿搭方案「${name}」`, 'success');
  });

  kbSelect.addEventListener('change', () => {
    draft.keyboardLayout = kbSelect.value as KeyboardLayoutId;
    void refreshStage();
  });

  camSelect.addEventListener('change', () => {
    draft.cameraPreset = camSelect.value as CameraPresetId;
    void refreshStage();
  });

  applyBtn.addEventListener('click', async () => {
    const updated = await updateAppearance({
      activePreset: draft.activePreset,
      bodyVariant: draft.bodyVariant,
      slots: draft.slots,
      tints: draft.tints,
      keyboardLayout: draft.keyboardLayout,
      cameraPreset: draft.cameraPreset,
    });
    savedSnapshot = cloneSettings(updated);
    draft = cloneSettings(updated);
    syncDirtyUi();
    setNotice(
      isTauriRuntime
        ? '已应用到桌面悬浮泰蛋并保存到本地配置。'
        : '已同步至网页预览主页面（支持多标签页实时联动）。',
      'success',
    );
  });

  const importInput = document.getElementById('ws-import-input') as HTMLInputElement;
  document.getElementById('ws-import-btn')?.addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const res = await importWorkshopPackBytes(Array.from(buf));
      setNotice(`已安全导入工坊包：${res.manifest.name} (v${res.manifest.version})`, 'success');
      await renderInstalledPacks();
    } catch (err) {
      setNotice(String(err), 'error');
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
    setNotice(
      bytes
        ? '已导出为 taenggeu-outfit.taengpack 分享包'
        : '网页预览已导出为 taenggeu-outfit.preset.json 预设文件',
      'success',
    );
  });

  await refreshStage();
  await renderInstalledPacks();
  window.addEventListener('resize', () => scene.resize());
}

void bootstrapWorkshop();
