import { readRewards } from '../platform/rewardPreview';
import { listen } from '@tauri-apps/api/event';
import { windowsRendering } from '../engine/windowsRendering';
import { badgeIcon, badgeView, badgeIds } from './badges';
import rewards from '../workshop/rewards.json';
import { createDesktopTranslator } from '../i18n/desktop';
import { invoke } from '@tauri-apps/api/core';
import { createCameraSelector } from './cameraSelector';
import { headphonePart } from '../workshop/headphonePalette';
import '../style.css';
import { createStage } from '../engine/createStage';
import {
  applyTranslations,
  getSiteLanguagePreference,
  normalizeLanguagePreference,
  normalizeSiteLanguage,
  resolveLanguage,
  setSiteLanguagePreference,
  SITE_LANGUAGE_KEY,
  type Translate,
} from '../i18n';
import { createWorkshopTranslator } from '../i18n/workshop';
import {
  clampOpacity,
  clampPetScale,
  exportWorkshopPresetBytes,
  getSettings,
  importWorkshopPackBytes,
  isTauriRuntime,
  listWorkshopPacks,
  normalizeFpsCap,
  subscribeRuntimeEvents,
  updateAppearance,
} from '../platform/bridge';
import {
  BUILTIN_EXPRESSIONS,
  BUILTIN_PARTS,
  BUILTIN_PRESETS,
  SLOT_LABELS,
  isPartLocked,
  lockedPresetPart, wearAccess,
} from '../workshop/catalog';
import type {
  AppSettings,
  BodyVariantId,
  ExpressionId,
  KeyboardLayoutId,
  PetAnimationState,
  PostureId,
  SoundProfileId,
  WorkshopSlotId,
  WorkshopSlotSelection,
} from '../state/types';

interface CustomPreset {
  presetId: string;
  name: string;
  bodyVariant: BodyVariantId;
  slots: WorkshopSlotSelection;
  tints: Record<string, Record<string, string>>;
  keyboardScale?: number;
  mouseScale?: number;
  scale?: number;
  opacity?: number;
  fpsCap?: number;
}

const CUSTOM_PRESETS_KEY = 'taenggeu-workshop.custom-presets.v1';
const THEME_KEY = 'taenggeu-workshop.theme.v1';
const SOUND_PROFILE_KEY = 'taenggeu-sound-profile';
const SIM_TYPING_VKS = [0x41, 0x4a, 0x53, 0x4b, 0x44, 0x4c, 0x46, 0x20];

function clampDeskScale(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1.45, Math.max(0.65, Number(value.toFixed(2))))
    : 1.0;
}

function slotToKey(slot: WorkshopSlotId): keyof WorkshopSlotSelection {
  switch (slot) {
    case 'body_finish':
      return 'bodyFinish';
    default:
      return slot;
  }
}

const DISALLOWED_TINT_PARTS = new Set(['fresh-ivory', 'baked-caramel']);

function stripDisallowedTints(
  tints: Record<string, Record<string, string>> | undefined,
): Record<string, Record<string, string>> {
  return Object.fromEntries(
    Object.entries(tints ?? {})
      .filter(([partId]) => !DISALLOWED_TINT_PARTS.has(partId))
      .map(([partId, channels]) => [partId, { ...channels }]),
  );
}

function cloneSettings(s: AppSettings): AppSettings {
  return {
    ...s,
    bodyVariant: 'regular',
    posture: s.posture ?? 'standing',
    keyboardScale: clampDeskScale(s.keyboardScale),
    mouseScale: clampDeskScale(s.mouseScale),
    slots: { ...s.slots },
    tints: stripDisallowedTints(s.tints),
  };
}

function workshopAppearance(settings: AppSettings) {
  const {
    activePreset, scale, opacity, fpsCap, bodyVariant, posture, keyboardScale,
    mouseScale, slots, tints, keyboardLayout, cameraPreset,
  } = settings;
  return {
    activePreset, scale, opacity, fpsCap, bodyVariant, posture, keyboardScale,
    mouseScale, slots, tints, keyboardLayout, cameraPreset,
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
    scale: s.scale,
    opacity: s.opacity,
    fpsCap: s.fpsCap,
    bodyVariant: s.bodyVariant,
    posture: s.posture ?? 'standing',
    keyboardScale: clampDeskScale(s.keyboardScale),
    mouseScale: clampDeskScale(s.mouseScale),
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

function saveBrowserPresets(list: CustomPreset[]): void {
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
  const camSelectorHost = document.getElementById('ws-cam-selector') as HTMLDivElement;
  const soundProfileSelect = document.getElementById('ws-sound-profile') as HTMLSelectElement;
  const petScaleInput = document.getElementById('ws-pet-scale') as HTMLInputElement;
  const petScaleValue = document.getElementById('ws-pet-scale-val')!;
  const opacityInput = document.getElementById('ws-opacity') as HTMLInputElement;
  const opacityValue = document.getElementById('ws-opacity-val')!;
  const fpsCapSelect = document.getElementById('ws-fps-cap') as HTMLSelectElement;
  const kbScaleInput = document.getElementById('ws-kb-scale') as HTMLInputElement;
  const kbScaleVal = document.getElementById('ws-kb-scale-val') as HTMLSpanElement;
  const kbScaleReset = document.getElementById('ws-kb-scale-reset') as HTMLButtonElement;
  const mouseScaleInput = document.getElementById('ws-mouse-scale') as HTMLInputElement;
  const mouseScaleVal = document.getElementById('ws-mouse-scale-val') as HTMLSpanElement;
  const mouseScaleReset = document.getElementById('ws-mouse-scale-reset') as HTMLButtonElement;
  const exprSelect = document.getElementById('ws-expr-select') as HTMLSelectElement;
  const stagePanel = document.querySelector('.ws-stage-panel') as HTMLDivElement;
  const dirtyPill = document.getElementById('ws-dirty-pill') as HTMLSpanElement;
  const revertBtn = document.getElementById('ws-revert-btn') as HTMLButtonElement;
  const applyBtn = document.getElementById('ws-apply-btn') as HTMLButtonElement;
  const sitePortal = document.body.dataset.sitePortal === 'true';
  const languageSelect = document.querySelector<HTMLSelectElement>('#ws-language');
  if (sitePortal) document.getElementById('ws-site-nav')?.removeAttribute('hidden');
  const bgToggleBtn = document.getElementById('ws-bg-toggle') as HTMLButtonElement;
  const bgLabel = document.getElementById('ws-bg-label') as HTMLSpanElement;
  const autoRotateBtn = document.getElementById('ws-autorotate-btn') as HTMLButtonElement;
  const resetCamBtn = document.getElementById('ws-reset-cam-btn') as HTMLButtonElement;
  const simTypeBtn = document.getElementById('ws-sim-type-btn') as HTMLButtonElement;
  const savePresetToggle = document.getElementById('ws-save-preset-toggle') as HTMLButtonElement;
  const savePresetForm = document.getElementById('ws-save-preset-form') as HTMLFormElement;
  const savePresetInput = document.getElementById('ws-save-preset-input') as HTMLInputElement;
  const savePresetCancel = document.getElementById('ws-save-preset-cancel') as HTMLButtonElement;

  const desktopLanguage = (settings: AppSettings) =>
    normalizeLanguagePreference('language' in settings ? settings.language : undefined);

  let savedSnapshot = cloneSettings(await getSettings());
  let languagePreference = sitePortal ? getSiteLanguagePreference() : desktopLanguage(savedSnapshot);
  let language = resolveLanguage(languagePreference);
  let t = createWorkshopTranslator(language);
  document.documentElement.lang = language;
  applyTranslations(document, t);
  if (languageSelect) languageSelect.value = languagePreference;

  const shortSlotLabel = (slot: WorkshopSlotId) => t(slot === 'body_finish' ? 'bodyShort' : `slot.${slot}`);
  const partName = (partId: string) => t(`part.${partId}`);
  const presetName = (presetId: string) => t(`preset.${presetId}`);

  const soundToggle = document.querySelector('[data-sound-toggle]')!;
  const soundLabel = soundToggle.querySelector('[data-sound-label]')!;
  const localizeSound = () => {
    const label = t(soundToggle.getAttribute('aria-pressed') === 'true' ? 'soundOn' : 'soundOff');
    if (soundLabel.textContent !== label) soundLabel.textContent = label;
  };
  // The active stage owns the sound toggle and updates it when preferences change.
  new MutationObserver(localizeSound).observe(soundLabel, { childList: true });
  localizeSound();
  let draft = cloneSettings(savedSnapshot);
  let previewState: PetAnimationState | null = null;
  let musicPreviewActive = false;
  const camSelector = createCameraSelector({
    labelKey: 'cameraPreset',
    onChange: (preset) => {
      draft.cameraPreset = preset;
      void refreshStage();
    },
  });
  camSelectorHost.append(camSelector.element);
  camSelector.setTranslator(t);
  const scene = await createStage(canvasHost, { orbit: true });
  let customPresets = loadCustomPresets();
  let nativePresetsReady = false;
  let draftReady = false;
  let recoveredDraft = false;
  if (isTauriRuntime) {
    try {
      const nativePresets = await invoke<CustomPreset[] | null>('read_workshop_data', { kind: 'presets' });
      if (nativePresets === null && customPresets.length) {
        await invoke('write_workshop_data', { kind: 'presets', value: customPresets });
      } else if (nativePresets !== null) {
        if (!Array.isArray(nativePresets)) throw new Error('Invalid preset library');
        customPresets = nativePresets;
      }
      nativePresetsReady = true;
    } catch (error) {
      console.error(error);
    }
    try {
      const stored = await invoke<Partial<AppSettings> | null>('read_workshop_data', { kind: 'draft' });
      if (stored) {
        draft = cloneSettings({ ...draft, ...workshopAppearance({ ...draft, ...stored }) });
        recoveredDraft = appearanceFingerprint(draft) !== appearanceFingerprint(savedSnapshot);
      }
      draftReady = true;
    } catch (error) {
      console.error(error);
    }
  }
  let activeSlot: WorkshopSlotId = 'body_finish';
  let activeExprId: ExpressionId = 'auto';
  let autoRotate = false;
  let simTimerIds: number[] = [];

  for (const expr of BUILTIN_EXPRESSIONS) {
    const opt = document.createElement('option');
    opt.value = expr.id;
    opt.textContent = t(`expr.${expr.id}`);
    exprSelect.appendChild(opt);
  }
  exprSelect.value = activeExprId;

  const setPreviewExpression = (expr: ExpressionId, notify = true) => {
    activeExprId = expr;
    exprSelect.value = expr;
    scene.setForcedExpression(expr);
    document.querySelectorAll<HTMLButtonElement>('[data-ws-expr]').forEach((b) => {
      b.classList.toggle('active', b.dataset.wsExpr === expr);
    });
    if (notify) {
      setNotice(expr === 'auto' ? 'notice.expressionAuto' : (translate) =>
        translate('notice.preview', { name: translate(`expr.${expr}`) }));
    }
  };

  exprSelect.addEventListener('change', () => {
    setPreviewExpression(exprSelect.value as ExpressionId);
  });

  const applyTheme = (dark: boolean) => {
    document.body.dataset.theme = dark ? 'dark' : 'light';
    stagePanel.classList.toggle('dark', dark);
    bgToggleBtn.setAttribute('aria-pressed', String(dark));
    bgLabel.textContent = t(dark ? 'lightStage' : 'darkStage');
    try {
      localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  };
  applyTheme(localStorage.getItem(THEME_KEY) === 'dark');

  type WorkshopNotice = string | ((translate: Translate) => string);
  let currentNotice: WorkshopNotice = 'stageHint';
  const renderNotice = () => {
    notice.textContent = typeof currentNotice === 'string' ? t(currentNotice) : currentNotice(t);
  };
  notice.removeAttribute('data-i18n');

  const setNotice = (message: WorkshopNotice, tone: 'info' | 'success' | 'error' = 'info') => {
    currentNotice = message;
    notice.dataset.tone = tone;
    renderNotice();
  };

  let writes = Promise.resolve();
  const persist = (kind: 'presets' | 'draft', value: unknown) => {
    writes = writes.then(() => invoke<void>('write_workshop_data', { kind, value })).catch((error) => {
      console.error(error);
      setNotice('notice.storageError', 'error');
    });
  };
  const saveCustomPresets = (list: CustomPreset[]) => {
    if (!isTauriRuntime || !nativePresetsReady) {
      saveBrowserPresets(list);
    } else {
      persist('presets', structuredClone(list));
    }
  };
  let lastDraft = recoveredDraft ? appearanceFingerprint(draft) : '';
  let draftTimer: number | undefined;
  let pendingDraft: ReturnType<typeof workshopAppearance> | null = null;
  const writeDraft = () => {
    if (draftTimer === undefined) return;
    window.clearTimeout(draftTimer);
    draftTimer = undefined;
    persist('draft', pendingDraft);
  };
  let offscreen = false;
  const syncVisibility = () => {
    if (document.hidden || offscreen) {
      for (const id of simTimerIds) window.clearTimeout(id);
      simTimerIds = [];
    }
    scene.setPaused(document.hidden || offscreen);
  };
  const observer = windowsRendering ? new IntersectionObserver(([entry]) => {
    offscreen = !entry.isIntersecting;
    syncVisibility();
  }) : null;
  observer?.observe(canvasHost);
  document.addEventListener('visibilitychange', syncVisibility);
  window.addEventListener('pageshow', syncVisibility);
  syncVisibility();
  window.addEventListener('pagehide', event => {
    writeDraft();
    scene.setPaused(true);
    if (!event.persisted) {
      for (const id of simTimerIds) window.clearTimeout(id);
      observer?.disconnect();
      scene.dispose();
    }
  });
  const syncDirtyUi = () => {
    const dirty = appearanceFingerprint(draft) !== appearanceFingerprint(savedSnapshot);
    dirtyPill.classList.toggle('hidden', !dirty);
    revertBtn.classList.toggle('hidden', !dirty);
    applyBtn.classList.toggle('is-dirty', dirty);
    const fingerprint = dirty ? appearanceFingerprint(draft) : '';
    if (draftReady && fingerprint !== lastDraft) {
      lastDraft = fingerprint;
      pendingDraft = dirty ? structuredClone(workshopAppearance(draft)) : null;
      window.clearTimeout(draftTimer);
      draftTimer = window.setTimeout(writeDraft, 220);
      if (!dirty) writeDraft();
    }
  };

  const wall = document.createElement('details');
  wall.className = 'ws-badges';
  presetList.after(wall);
  let earned = new Set<string>();
  const goals = new Map(Object.entries(rewards));
  let collected = wearAccess([]);
  const locked = (id: string) => isPartLocked(id, collected, isTauriRuntime);
  const condition = (id: string) => {
    const label = createDesktopTranslator(language);
    const goal = goals.get(id)!;
    if (badgeView(goal, earned.has(goal)).secret) return '??? · ' + label('hint.' + goal);
    return '🔒 ' + label('achievement.' + goal) + ' · ' + label('albumAuto');
  };
  const renderPresets = () => {
    const label = createDesktopTranslator(language);
    const summary = document.createElement('summary');
    summary.textContent = label('myAchievements') + ' · ' + badgeIds.filter(id => earned.has(id)).length + ' / ' + badgeIds.length;
    wall.replaceChildren(summary, ...badgeIds.map(id => {
      const badge = badgeView(id, earned.has(id));
      const row = document.createElement('div');
      row.append(badgeIcon(badge.src), badge.secret ? '??? · ' + label('hint.' + id) : label(badge.label));
      return row;
    }));
    presetList.innerHTML = '';
    for (const p of BUILTIN_PRESETS) {
      const lockedPart = lockedPresetPart(p, collected, isTauriRuntime);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ws-choice-btn ${draft.activePreset === p.presetId ? 'active' : ''}`;
      btn.disabled = Boolean(lockedPart);
      const meta = document.createElement('span');
      meta.className = 'ws-part-meta';
      meta.textContent = presetName(p.presetId);
      if (lockedPart) {
        const hint = document.createElement('small');
        hint.textContent = condition(lockedPart);
        meta.append(hint);
      }
      btn.append(meta);
      if (p.tag) {
        const tag = document.createElement('span');
        tag.className = 'ws-custom-tag';
        tag.textContent = p.tag;
        btn.append(tag);
      }
      btn.addEventListener('click', () => {
        draft.activePreset = p.presetId;
        draft.bodyVariant = p.bodyVariant;
        draft.slots = { ...p.slots };
        draft.tints = {};
        void refreshStage();
        setNotice((translate) =>
          translate('notice.switched', { name: translate(`preset.${p.presetId}`) }));
      });
      presetList.appendChild(btn);
    }
    for (const cp of customPresets) {
      const wrap = document.createElement('div');
      wrap.className = `ws-custom-preset ${draft.activePreset === cp.presetId ? 'active' : ''}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-custom-preset-apply';
      btn.innerHTML = `<span class="ws-choice-title">${escapeHtml(cp.name)}</span><span class="ws-custom-tag">${escapeHtml(t('customTag'))}</span>`;
      btn.addEventListener('click', () => {
        draft.activePreset = cp.presetId;
        draft.bodyVariant = 'regular';
        draft.slots = { ...cp.slots };
        draft.tints = stripDisallowedTints(cp.tints);
        draft.scale = cp.scale === undefined ? draft.scale : clampPetScale(cp.scale);
        draft.opacity = cp.opacity === undefined ? draft.opacity : clampOpacity(cp.opacity);
        draft.fpsCap = cp.fpsCap === undefined ? draft.fpsCap : normalizeFpsCap(cp.fpsCap);
        if (typeof cp.keyboardScale === 'number') {
          draft.keyboardScale = clampDeskScale(cp.keyboardScale);
        }
        if (typeof cp.mouseScale === 'number') {
          draft.mouseScale = clampDeskScale(cp.mouseScale);
        }
        void refreshStage();
        setNotice((translate) => translate('notice.loaded', { name: cp.name }));
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ws-custom-preset-del';
      del.title = t('deletePreset', { name: cp.name });
      del.setAttribute('aria-label', del.title);
      del.textContent = '×';
      del.addEventListener('click', () => {
        customPresets = customPresets.filter((item) => item.presetId !== cp.presetId);
        saveCustomPresets(customPresets);
        if (draft.activePreset === cp.presetId) draft.activePreset = 'custom';
        renderPresets();
        syncDirtyUi();
        setNotice((translate) => translate('notice.deleted', { name: cp.name }));
      });
      wrap.append(btn, del);
      presetList.appendChild(wrap);
    }
  };

  const focusSlot = (slot: WorkshopSlotId, scrollInspector = true) => {
    activeSlot = slot;
    renderSlotTabs();
    renderSlotPanel();
    renderOutfitSummary();
    renderInspector(scrollInspector);
  };

  const renderSlotTabs = () => {
    const slotIds = Object.keys(SLOT_LABELS) as WorkshopSlotId[];
    let nonEmpty = 0;
    for (const s of slotIds) {
      if (draft.slots[slotToKey(s)] !== null) nonEmpty++;
    }
    equippedCount.textContent = `${nonEmpty}/${slotIds.length}`;

    if (!slotTabs.children.length) {
      for (const slot of slotIds) {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.role = 'tab';
        tab.className = 'ws-slot-tab';
        tab.dataset.slot = slot;
        tab.innerHTML = `<span></span><span class="ws-slot-dot" aria-hidden="true"></span>`;
        tab.addEventListener('click', () => focusSlot(slot));
        slotTabs.appendChild(tab);
      }
    }

    for (const el of Array.from(slotTabs.children)) {
      const tab = el as HTMLButtonElement;
      const slot = tab.dataset.slot as WorkshopSlotId;
      tab.querySelector('span')!.textContent = shortSlotLabel(slot);
      const isSelected = slot === activeSlot;
      const isEquipped = draft.slots[slotToKey(slot)] !== null;
      tab.classList.toggle('active', isSelected);
      tab.classList.toggle('has-item', isEquipped);
      tab.setAttribute('aria-selected', String(isSelected));
    }
  };

  const syncCollection = async () => {
    if (!isTauriRuntime) return;
    const [unlocked, ids, member] = await readRewards();
    earned = new Set(unlocked);
    collected = wearAccess(ids, member);
    renderPresets();
    renderSlotPanel();
  };
  const renderSlotPanel = () => {
    slotPanel.innerHTML = '';
    const header = document.createElement('div');
    header.className = 'ws-slot-panel-head';
    const title = document.createElement('span');
    title.className = 'ws-slot-panel-title';
    title.textContent = t(`slot.${activeSlot}`);
    header.appendChild(title);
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
          <strong>${escapeHtml(t('unequip'))}</strong>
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
          <strong>${escapeHtml(partName(part.partId))}</strong>
        </span>
      `;
      if (part.description) card.title = t(part.description);
      if (locked(part.partId)) {
        card.disabled = true;
        const hint = document.createElement('small');
        hint.textContent = condition(part.partId);
        card.querySelector('.ws-part-meta')!.append(hint);
        const swatch = card.querySelector<HTMLElement>('.ws-part-swatch')!;
        swatch.style.background = 'linear-gradient(145deg,#a6a3b0,#575769)';
        swatch.style.clipPath = part.slot === 'shell'
          ? 'polygon(0 25%,25% 42%,50% 22%,75% 42%,100% 25%,85% 85%,50% 100%,15% 85%)'
          : 'polygon(0 60%,15% 25%,50% 10%,85% 25%,100% 60%,90% 90%,50% 70%,10% 90%)';
      }
      card.addEventListener('click', () => {
        draft.slots[key] = part.partId;
        draft.activePreset = 'custom';
        void refreshStage();
      });
      list.appendChild(card);
    }

    slotPanel.appendChild(list);

    if (activeSlot === 'face') {
      const exprSec = document.createElement('div');
      exprSec.className = 'ws-expr-section';
      const exprHead = document.createElement('div');
      exprHead.className = 'ws-expr-head';
      const expressionCount = BUILTIN_EXPRESSIONS.length - 1; // Exclude automatic mode.
      exprHead.innerHTML = `<span>${escapeHtml(t('expressionPreview'))}</span><span>${escapeHtml(t('expressionCount', { count: expressionCount }))}</span>`;
      exprSec.appendChild(exprHead);

      const exprGrid = document.createElement('div');
      exprGrid.className = 'ws-expr-grid';
      for (const expr of BUILTIN_EXPRESSIONS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.wsExpr = expr.id;
        btn.className = `ws-expr-btn ${activeExprId === expr.id ? 'active' : ''}`;
        btn.innerHTML = `<strong>${escapeHtml(t(`expr.${expr.id}`))}</strong><small>${escapeHtml(t(`exprTag.${expr.id}`))}</small>`;
        btn.addEventListener('click', () => setPreviewExpression(expr.id));
        exprGrid.appendChild(btn);
      }
      exprSec.appendChild(exprGrid);
      slotPanel.appendChild(exprSec);
    }
  };

  const renderOutfitSummary = () => {
    outfitSummary.innerHTML = '';
    for (const slot of Object.keys(SLOT_LABELS) as WorkshopSlotId[]) {
      const partId = draft.slots[slotToKey(slot)];
      const part = partId ? BUILTIN_PARTS.find((p) => p.partId === partId) : null;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `ws-summary-chip ${slot === activeSlot ? 'is-current' : ''} ${part ? 'equipped' : 'empty'}`;
      chip.innerHTML = `<span class="ws-summary-k">${escapeHtml(shortSlotLabel(slot))}</span><span class="ws-summary-v">${escapeHtml(part ? partName(part.partId) : t('none'))}</span>`;
      chip.addEventListener('click', () => focusSlot(slot));
      outfitSummary.appendChild(chip);
    }
  };

  const syncResetAllState = () => {
    resetAllTintsBtn.disabled = Object.keys(draft.tints).length === 0;
  };

  const syncFocusHighlightInPlace = (targetSlot: WorkshopSlotId | 'headphones') => {
    if (targetSlot === 'headphones') return;
    if (activeSlot !== targetSlot) {
      activeSlot = targetSlot;
      renderSlotTabs();
      renderSlotPanel();
      renderOutfitSummary();
    }
    for (const el of Array.from(inspector.children)) {
      if (!(el instanceof HTMLElement) || !el.classList.contains('ws-tint-card')) continue;
      const isFocused = el.dataset.slot === targetSlot;
      el.classList.toggle('is-focused', isFocused);
      const badge = el.querySelector('.ws-tint-badge');
      if (badge) badge.classList.toggle('hidden', !isFocused);
    }
  };

  const renderInspector = (scrollFocused = false) => {
    inspector.innerHTML = '';
    const activeIds = Object.values(draft.slots).filter((v): v is string => Boolean(v));
    const equippedParts = BUILTIN_PARTS.filter((p) => activeIds.includes(p.partId));
    const activeSlotPartId = draft.slots[slotToKey(activeSlot)];
    const headphones = musicPreviewActive ? headphonePart(draft.slots) : null;
    const activeSlotPart = equippedParts.find((part) => part.partId === activeSlotPartId);

    // Sort focused slot's part first so selecting a part on the left surfaces its palette immediately
    equippedParts.sort((a, b) => {
      if (a.slot === activeSlot && b.slot !== activeSlot) return -1;
      if (b.slot === activeSlot && a.slot !== activeSlot) return 1;
      return 0;
    });

    const activeParts = headphones ? [headphones, ...equippedParts] : equippedParts;
    if (activeSlotPart && !activeSlotPart.tintChannels?.length && equippedParts.some((p) => p.tintChannels?.length)) {
      const hint = document.createElement('div');
      hint.className = 'ws-focus-hint';
      hint.textContent = t('fixedTint', { name: partName(activeSlotPart.partId) });
      inspector.appendChild(hint);
    } else if (!activeSlotPart && equippedParts.some((p) => p.tintChannels?.length)) {
      const hint = document.createElement('div');
      hint.className = 'ws-focus-hint';
      hint.textContent = t('slotEmpty', { name: t(`slot.${activeSlot}`) });
      inspector.appendChild(hint);
    }

    let firstFocusedCard: HTMLElement | null = null;
    for (const part of activeParts) {
      if (!part.tintChannels?.length) continue;
      const isFocusedPart = part.slot === activeSlot;
      for (const ch of part.tintChannels) {
        const currentHex = (draft.tints[part.partId]?.[ch.id] ?? ch.defaultHex).toLowerCase();
        const card = document.createElement('div');
        card.className = `ws-tint-card ${isFocusedPart ? 'is-focused' : ''}`;
        card.dataset.slot = part.slot;
        card.dataset.partId = part.partId;
        if (isFocusedPart && !firstFocusedCard) firstFocusedCard = card;

        const top = document.createElement('div');
        top.className = 'ws-tint-top';

        const headRow = document.createElement('div');
        headRow.className = 'ws-tint-head';

        const lbl = document.createElement('label');
        lbl.className = 'ws-tint-label';
        lbl.textContent = `${partName(part.partId)} · ${t(`tint.${part.slot === 'keyboard' ? 'keyboard' : part.partId}.${ch.id}`)}`;

        const badge = document.createElement('span');
        badge.className = `ws-tint-badge ${isFocusedPart ? '' : 'hidden'}`;
        badge.textContent = t('currentTint');
        headRow.append(lbl, badge);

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
        reset.textContent = t('reset');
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
          syncFocusHighlightInPlace(part.slot);
          syncResetAllState();
          syncDirtyUi();
          renderSlotPanel();
          scene.applyTints(draft);
        };

        card.addEventListener('pointerdown', () => syncFocusHighlightInPlace(part.slot));
        picker.addEventListener('input', () => applyChannelHex(picker.value));
        reset.addEventListener('click', () => applyChannelHex(ch.defaultHex));

        controls.append(hexCode, picker, reset);
        top.append(headRow, controls);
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
            sBtn.title = t(`swatch.${part.partId}.${ch.id}.${sw.hex}`);
            sBtn.setAttribute('aria-label', t('swatchLabel', {
              part: partName(part.partId),
              color: sBtn.title,
            }));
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
      empty.textContent = t('tintsEmpty');
      inspector.appendChild(empty);
    }
    if (scrollFocused && firstFocusedCard) {
      firstFocusedCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    syncResetAllState();
  };

  const syncStageControls = () => {
    petScaleInput.value = String(draft.scale);
    petScaleValue.textContent = `${Math.round(draft.scale * 100)}%`;
    opacityInput.value = String(draft.opacity);
    opacityValue.textContent = `${Math.round(draft.opacity * 100)}%`;
    fpsCapSelect.value = String(draft.fpsCap);
    canvasHost.style.setProperty('--pet-scale', String(draft.scale));
    canvasHost.style.setProperty('--pet-opacity', String(draft.opacity));
  };

  const syncScaleControls = () => {
    const kbScale = clampDeskScale(draft.keyboardScale);
    const mouseScale = clampDeskScale(draft.mouseScale);
    draft.keyboardScale = kbScale;
    draft.mouseScale = mouseScale;
    kbScaleInput.value = String(kbScale);
    kbScaleVal.textContent = `${Math.round(kbScale * 100)}%`;
    kbScaleReset.disabled = Math.abs(kbScale - 1) < 0.001;
    mouseScaleInput.value = String(mouseScale);
    mouseScaleVal.textContent = `${Math.round(mouseScale * 100)}%`;
    mouseScaleReset.disabled = Math.abs(mouseScale - 1) < 0.001;
    scene.setDeskScale(kbScale, mouseScale, draft.mouseGap);
  };

  const syncSoundProfileSelect = () => {
    const stored = localStorage.getItem(SOUND_PROFILE_KEY);
    const profile: SoundProfileId = stored === 'thock' || stored === 'walnut' ? stored : 'cream';
    soundProfileSelect.value = profile;
    scene.setSoundProfile(profile);
  };
  syncSoundProfileSelect();
  window.addEventListener('storage', (e) => {
    if (e.key === SOUND_PROFILE_KEY) syncSoundProfileSelect();
  });

  const refreshStage = async () => {
    kbSelect.value = draft.keyboardLayout;
    camSelector.setValue(draft.cameraPreset);
    const currentPosture = draft.posture ?? 'standing';
    document.querySelectorAll<HTMLButtonElement>('[data-ws-posture]').forEach((b) => {
      b.classList.toggle('active', b.dataset.wsPosture === currentPosture);
    });
    renderPresets();
    renderSlotTabs();
    renderSlotPanel();
    renderOutfitSummary();
    renderInspector();
    syncStageControls();
    syncScaleControls();
    syncDirtyUi();
    await scene.applySettings(draft);
    scene.setDeskScale(draft.keyboardScale, draft.mouseScale, draft.mouseGap);
  };

  let installedPacks: Awaited<ReturnType<typeof listWorkshopPacks>> = [];
  let installedPacksRevision = 0;
  let skinDirectory = savedSnapshot.skinDirectory;
  const renderInstalledPacks = () => {
    const packs = installedPacks;
    installedList.innerHTML = '';
    if (!packs.length) {
      installedList.textContent = t(isTauriRuntime ? 'packsEmpty' : 'webPreview');
      return;
    }
    for (const pack of packs) {
      const item = document.createElement('div');
      item.className = 'ws-pack-card';
      item.innerHTML = `<strong>${escapeHtml(pack.manifest.name)}</strong> <small>v${escapeHtml(pack.manifest.version)}</small><div>${escapeHtml(t(pack.manifest.parts.length === 1 ? 'partCount.one' : 'partCount', { count: pack.manifest.parts.length }))}</div>`;
      installedList.appendChild(item);
    }
  };

  const refreshInstalledPacks = async () => {
    const revision = ++installedPacksRevision;
    const packs = await listWorkshopPacks();
    if (revision !== installedPacksRevision) return;
    installedPacks = packs;
    renderInstalledPacks();
  };

  const updateLanguage = () => {
    if (languageSelect) languageSelect.value = languagePreference;
    const nextLanguage = resolveLanguage(languagePreference);
    if (language === nextLanguage) return;

    language = nextLanguage;
    t = createWorkshopTranslator(language);
    document.documentElement.lang = language;
    applyTranslations(document, t);
    localizeSound();
    bgLabel.textContent = t(document.body.dataset.theme === 'dark' ? 'lightStage' : 'darkStage');
    for (const option of exprSelect.options) option.textContent = t(`expr.${option.value}`);
    renderPresets();
    renderSlotTabs();
    renderSlotPanel();
    renderOutfitSummary();
    renderInspector();
    renderInstalledPacks();
    renderNotice();
    camSelector.setTranslator(t);
  };

  if (sitePortal) {
    languageSelect?.addEventListener('change', () => {
      const selected = normalizeSiteLanguage(languageSelect.value);
      languagePreference = selected;
      setSiteLanguagePreference(selected);
      updateLanguage();
    });
    window.addEventListener('storage', (event) => {
      if (event.key !== SITE_LANGUAGE_KEY && event.key !== null) return;
      languagePreference = getSiteLanguagePreference();
      updateLanguage();
    });
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      languagePreference = getSiteLanguagePreference();
      updateLanguage();
    });
  } else {
    void listen('preset-library-changed',async()=>{
      await writes;
      const list=await invoke<CustomPreset[] | null>('read_workshop_data',{kind:'presets'});
      if (Array.isArray(list)) {customPresets=list; renderPresets();}
    });
    void subscribeRuntimeEvents({
      onSettings(settings) {
        if (draft.mouseGap !== settings.mouseGap) {
          draft.mouseGap = settings.mouseGap;
          scene.setDeskScale(draft.keyboardScale, draft.mouseScale, draft.mouseGap);
        }
        languagePreference = desktopLanguage(settings);
        updateLanguage();
        if (skinDirectory !== settings.skinDirectory) {
          skinDirectory = settings.skinDirectory;
          void refreshInstalledPacks().catch(console.error);
        }
      },
    });
    window.addEventListener('languagechange', updateLanguage);
  }

  document.querySelectorAll<HTMLButtonElement>('[data-ws-posture]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const posture = btn.dataset.wsPosture as PostureId;
      draft.posture = posture;
      document
        .querySelectorAll('[data-ws-posture]')
        .forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      scene.setPosture(posture);
      syncDirtyUi();
      setNotice((translate) =>
        translate('notice.switched', { name: translate(`posture.${posture}`) }));
    });
  });

  const musicPreview = document.getElementById('ws-music-preview')!;
  musicPreview.addEventListener('click', () => {
    musicPreviewActive = !musicPreviewActive;
    musicPreview.setAttribute('aria-pressed', String(musicPreviewActive));
    musicPreview.classList.toggle('active', musicPreviewActive);
    scene.setMusicPlaying(musicPreviewActive);
    renderInspector();
    inspector.scrollTop = 0;
  });

  document.querySelectorAll<HTMLButtonElement>('[data-ws-state]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document
        .querySelectorAll('[data-ws-state]')
        .forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const s = btn.dataset.wsState as PetAnimationState;
      previewState = s === 'idle' ? null : s;
      if (s === 'privacy') {
        for (const id of simTimerIds) window.clearTimeout(id);
        simTimerIds = [];
        pressedVks.clear();
      }
      scene.setForcedPreview(previewState);
      if (s === 'typing') {
        scene.triggerKeyDown(0x41);
        window.setTimeout(() => scene.triggerKeyUp(0x41), 110);
      }
      if (s === 'petting') scene.triggerDirectPet();
    });
  });

  // Short click on 3D canvas triggers petting without interfering with OrbitControls drag
  let canvasDownPos: { x: number; y: number } | null = null;
  canvasHost.addEventListener('pointerdown', (e) => {
    if (e.button === 0) canvasDownPos = { x: e.clientX, y: e.clientY };
    if (e.button === 0 || e.button === 2) {
      scene.triggerMouseDown(e.button === 2 ? 'right' : 'left');
    }
  });
  canvasHost.addEventListener('pointerup', (e) => {
    if (!canvasDownPos || e.button !== 0) return;
    const dist = Math.hypot(e.clientX - canvasDownPos.x, e.clientY - canvasDownPos.y);
    canvasDownPos = null;
    if (dist < 4) scene.triggerDirectPet(e);
  });
  window.addEventListener('pointerup', (e) => {
    if (e.button === 0 || e.button === 2) {
      scene.triggerMouseUp(e.button === 2 ? 'right' : 'left');
    }
  });
  canvasHost.addEventListener(
    'wheel',
    (e) => {
      scene.triggerMouseWheel(e.deltaY);
    },
    { passive: true },
  );

  const pressedVks = new Set<number>();
  window.addEventListener('keydown', (event) => {
    if (
      previewState === 'privacy' ||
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
    const vk = event.keyCode || 0x41;
    pressedVks.add(vk);
    scene.triggerKeyDown(vk, event.repeat);
  });
  window.addEventListener('keyup', (event) => {
    const vk = event.keyCode || 0x41;
    pressedVks.delete(vk);
    scene.triggerKeyUp(vk);
  });
  window.addEventListener('blur', () => {
    for (const vk of pressedVks) scene.triggerKeyUp(vk);
    pressedVks.clear();
    scene.triggerMouseUp('left');
    scene.triggerMouseUp('right');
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
    setNotice('notice.cameraReset');
  });

  simTypeBtn.addEventListener('click', () => {
    for (const id of simTimerIds) window.clearTimeout(id);
    simTimerIds = [];
    // Clear forced non-typing state so typing heat & happy expression preview visibly
    document.querySelectorAll('[data-ws-state]').forEach((b) => b.classList.remove('active'));
    document.querySelector('[data-ws-state="idle"]')?.classList.add('active');
    previewState = null;
    scene.setForcedPreview(null);
    SIM_TYPING_VKS.forEach((vk, idx) => {
      const downId = window.setTimeout(() => scene.triggerKeyDown(vk), idx * 80);
      const upId = window.setTimeout(() => scene.triggerKeyUp(vk), idx * 80 + 110);
      simTimerIds.push(downId, upId);
    });
    setNotice('notice.typing');
  });

  resetAllTintsBtn.addEventListener('click', () => {
    draft.tints = {};
    scene.applyTints(draft);
    renderInspector();
    renderSlotPanel();
    syncDirtyUi();
    setNotice('notice.tintReset');
  });

  revertBtn.addEventListener('click', () => {
    draft = cloneSettings(savedSnapshot);
    void refreshStage();
    setNotice('notice.settingsReset');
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
      bodyVariant: 'regular',
      slots: { ...draft.slots },
      tints: stripDisallowedTints(draft.tints),
      keyboardScale: draft.keyboardScale,
      mouseScale: draft.mouseScale,
      scale: draft.scale,
      opacity: draft.opacity,
      fpsCap: draft.fpsCap,
    };
    customPresets = [preset, ...customPresets].slice(0, 12);
    saveCustomPresets(customPresets);
    draft.activePreset = preset.presetId;
    savePresetForm.classList.add('hidden');
    renderPresets();
    syncDirtyUi();
    setNotice((translate) => translate('notice.saved', { name }), 'success');
  });

  kbSelect.addEventListener('change', () => {
    draft.keyboardLayout = kbSelect.value as KeyboardLayoutId;
    void refreshStage();
  });

  soundProfileSelect.addEventListener('change', () => {
    const profile: SoundProfileId = soundProfileSelect.value === 'thock' ? 'thock' : soundProfileSelect.value === 'walnut' ? 'walnut' : 'cream';
    scene.setSoundProfile(profile);
    scene.triggerKeyDown(0x41);
    window.setTimeout(() => scene.triggerKeyUp(0x41), 95);
    setNotice((translate) =>
      translate('notice.switched', { name: translate(`profile.${profile}`) }));
  });

  petScaleInput.addEventListener('input', () => {
    draft.scale = clampPetScale(petScaleInput.valueAsNumber);
    syncStageControls();
    syncDirtyUi();
  });

  opacityInput.addEventListener('input', () => {
    draft.opacity = clampOpacity(opacityInput.valueAsNumber);
    syncStageControls();
    syncDirtyUi();
  });

  fpsCapSelect.addEventListener('change', () => {
    draft.fpsCap = normalizeFpsCap(Number(fpsCapSelect.value));
    syncDirtyUi();
    void scene.applySettings(draft);
  });

  kbScaleInput.addEventListener('input', () => {
    draft.keyboardScale = clampDeskScale(parseFloat(kbScaleInput.value));
    syncScaleControls();
    syncDirtyUi();
  });

  kbScaleReset.addEventListener('click', () => {
    draft.keyboardScale = 1.0;
    syncScaleControls();
    syncDirtyUi();
    setNotice('notice.keyboardReset');
  });

  mouseScaleInput.addEventListener('input', () => {
    draft.mouseScale = clampDeskScale(parseFloat(mouseScaleInput.value));
    syncScaleControls();
    syncDirtyUi();
  });

  mouseScaleReset.addEventListener('click', () => {
    draft.mouseScale = 1.0;
    syncScaleControls();
    syncDirtyUi();
    setNotice('notice.mouseReset');
  });

  if (isTauriRuntime) {
    const update = () => void syncCollection().catch(console.error);
    window.addEventListener('focus', update);
    wall.addEventListener('toggle', () => { if (wall.open) update(); });
    window.addEventListener('storage', e => {
      if (e.key === 'taenggeu.collectionChanged') update();
    });
    update();
  }
  applyBtn.addEventListener('click', async () => {
    if (Object.values(draft.slots).some(id => id && locked(id) && !Object.values(savedSnapshot.slots).includes(id))) {
      setNotice(() => createDesktopTranslator(language)('albumAuto'));
      return;
    }
    let updated: AppSettings;
    try {
      updated = await updateAppearance({
        activePreset: draft.activePreset,
        bodyVariant: draft.bodyVariant,
        posture: draft.posture ?? 'standing',
        slots: draft.slots,
        tints: draft.tints,
        keyboardLayout: draft.keyboardLayout,
        cameraPreset: draft.cameraPreset,
        keyboardScale: draft.keyboardScale,
        mouseScale: draft.mouseScale,
        scale: draft.scale,
        opacity: draft.opacity,
        fpsCap: draft.fpsCap,
      });
    } catch (err) {
      setNotice((translate) => translate('notice.applyError', { detail: String(err) }), 'error');
      return;
    }
    savedSnapshot = cloneSettings(updated);
    draft = cloneSettings(updated);
    syncStageControls();
    syncScaleControls();
    syncDirtyUi();
    setNotice(isTauriRuntime ? 'notice.applied' : 'notice.webSaved', 'success');
  });

  const importInput = document.getElementById('ws-import-input') as HTMLInputElement;
  document.getElementById('ws-import-btn')?.addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const source = await file.text();
        let parsed: Partial<CustomPreset> & { slots?: Record<string, string | null> };
        try {
          parsed = JSON.parse(source);
        } catch {
          setNotice('notice.invalidJson', 'error');
          return;
        }
        if (!parsed || typeof parsed !== 'object' || !parsed.slots || typeof parsed.name !== 'string') {
          setNotice('notice.invalidJson', 'error');
          return;
        }
        const s = parsed.slots;
        const imported: CustomPreset = {
          presetId: `skin-${Date.now()}`,
          name: parsed.name.trim().slice(0, 24) || t('importedSkin'),
          bodyVariant: 'regular',
          slots: {
            bodyFinish: s.bodyFinish ?? s.body_finish ?? draft.slots.bodyFinish,
            shell: s.shell ?? null,
            face: s.face ?? draft.slots.face,
            headwear: s.headwear ?? null,
            eyewear: s.eyewear ?? null,
            keyboard: s.keyboard ?? draft.slots.keyboard,
          },
          tints: stripDisallowedTints(parsed.tints),
          ...(typeof parsed.scale === 'number' ? { scale: clampPetScale(parsed.scale) } : {}),
          ...(typeof parsed.opacity === 'number' ? { opacity: clampOpacity(parsed.opacity) } : {}),
          ...(typeof parsed.fpsCap === 'number' ? { fpsCap: normalizeFpsCap(parsed.fpsCap) } : {}),
          ...(typeof parsed.keyboardScale === 'number'
            ? { keyboardScale: clampDeskScale(parsed.keyboardScale) }
            : {}),
          ...(typeof parsed.mouseScale === 'number'
            ? { mouseScale: clampDeskScale(parsed.mouseScale) }
            : {}),
        };
        customPresets = [imported, ...customPresets].slice(0, 12);
        saveCustomPresets(customPresets);
        draft.activePreset = imported.presetId;
        draft.bodyVariant = 'regular';
        draft.slots = { ...imported.slots };
        draft.tints = stripDisallowedTints(imported.tints);
        draft.scale = imported.scale ?? draft.scale;
        draft.opacity = imported.opacity ?? draft.opacity;
        draft.fpsCap = imported.fpsCap ?? draft.fpsCap;
        if (typeof imported.keyboardScale === 'number') draft.keyboardScale = imported.keyboardScale;
        if (typeof imported.mouseScale === 'number') draft.mouseScale = imported.mouseScale;
        await refreshStage();
        setNotice((translate) => translate('notice.imported', { name: imported.name }), 'success');
      } else {
        if (!isTauriRuntime) {
          setNotice('notice.packDesktop', 'error');
          return;
        }
        const buf = new Uint8Array(await file.arrayBuffer());
        const res = await importWorkshopPackBytes(Array.from(buf));
        setNotice((translate) => translate('notice.packImported', {
          name: res.manifest.name,
          version: res.manifest.version,
        }), 'success');
        await refreshInstalledPacks();
      }
    } catch (err) {
      setNotice((translate) => translate('notice.importError', { detail: String(err) }), 'error');
    } finally {
      importInput.value = '';
    }
  });

  document.getElementById('ws-export-btn')?.addEventListener('click', async () => {
    const builtin = BUILTIN_PRESETS.find((preset) => preset.presetId === draft.activePreset);
    const activeName = customPresets.find((preset) => preset.presetId === draft.activePreset)?.name ??
      (builtin ? presetName(builtin.presetId) : t('customSkin'));
    const presetPayload = JSON.stringify(
      {
        presetId: `skin-${Date.now()}`,
        name: activeName,
        bodyVariant: 'regular',
        slots: draft.slots,
        tints: stripDisallowedTints(draft.tints),
        keyboardScale: draft.keyboardScale,
        mouseScale: draft.mouseScale,
        scale: draft.scale,
        opacity: draft.opacity,
        fpsCap: draft.fpsCap,
      },
      null,
      2,
    );
    let bytes: number[] | null;
    try {
      bytes = await exportWorkshopPresetBytes({
        presetJson: presetPayload,
        packId: `taenggeu.skin-${Date.now()}`,
        name: activeName,
      });
    } catch (err) {
      setNotice((translate) => translate('notice.exportError', { detail: String(err) }), 'error');
      return;
    }
    const blob = bytes
      ? new Blob([new Uint8Array(bytes)], { type: 'application/zip' })
      : new Blob([presetPayload], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = bytes ? 'taenggeu-skin.taengpack' : 'taenggeu-skin.json';
    a.click();
    URL.revokeObjectURL(a.href);
    setNotice(
      bytes ? 'notice.exportPack' : 'notice.exportJson',
      'success',
    );
  });

  await refreshStage();
  await refreshInstalledPacks();
  if (recoveredDraft) setNotice('notice.draftRecovered');
  if (isTauriRuntime && (!draftReady || !nativePresetsReady)) setNotice('notice.storageError', 'error');
  window.addEventListener('resize', () => scene.resize());
}

void bootstrapWorkshop();
