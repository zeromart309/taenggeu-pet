import { windowsRendering } from '../engine/windowsRendering';
import { createStage } from '../engine/createStage';
import type { TaenggeuStage } from '../engine/stage';
import { openWorkshop } from '../platform/bridge';
import type { AppSettings, PostureId, WorkshopSlotSelection } from '../state/types';
import { BUILTIN_PARTS, BUILTIN_PRESETS, type BuiltinPreset } from '../workshop/catalog';
import { HEADPHONE_PART_ID, headphonePart } from '../workshop/headphonePalette';

export interface SkinPreviewOptions {
  previewHost: HTMLElement;
  cardsHost: HTMLElement;
  selectElement: HTMLSelectElement;
  onSelectPreset: (preset: BuiltinPreset) => Promise<void>;
  onChangePosture: (posture: PostureId) => void;
}

export interface SkinPreviewHandle {
  update: (settings: AppSettings) => void;
  setTranslator: (translate: (key: string) => string) => void;
  setVisible: (visible: boolean) => void;
  setBusy: (busy: boolean) => void;
  dispose: () => void;
}

const partColorMap = new Map(
  BUILTIN_PARTS.map((part) => [part.partId, part.previewHex ?? '#f5e2a8']),
);

function resolveSwatchColors(
  slots: WorkshopSlotSelection,
  tints?: Record<string, Record<string, string>>,
): { body: string; shell: string; accent: string; keyboard: string } {
  const body = partColorMap.get(slots.bodyFinish ?? 'fresh-ivory') ?? '#fbfaf6';
  const shellPartId = slots.shell ?? 'yellow-jagged-shell';
  const shell = tints?.[shellPartId]?.shell ?? partColorMap.get(shellPartId) ?? '#f5e2a8';
  const accentPartId = slots.eyewear ?? slots.headwear;
  const accent = accentPartId
    ? (tints?.[accentPartId]?.frame
      ?? tints?.[accentPartId]?.cap
      ?? tints?.[accentPartId]?.towel
      ?? partColorMap.get(accentPartId)
      ?? '#d97706')
    : shell;
  const keyboard = partColorMap.get(slots.keyboard ?? 'cream-65') ?? '#f3eee2';
  return { body, shell, accent, keyboard };
}

function toPreviewSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    scale: 1,
    petScale: 1,
    keyboardScale: 1,
    mouseScale: 1,
    mouseGap: 1,
    opacity: 1,
  };
}

function createLockIcon(): HTMLSpanElement {
  const lock = document.createElement('span');
  lock.className = 'skin-pill-lock';
  lock.setAttribute('aria-hidden', 'true');
  lock.hidden = true;
  lock.innerHTML =
    '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="7" width="9" height="6.5" rx="1.6"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
  return lock;
}

export function createSkinPreview(options: SkinPreviewOptions): SkinPreviewHandle {
  const { previewHost, cardsHost, selectElement, onSelectPreset, onChangePosture } = options;

  let translate = (key: string) => key;
  let latestSettings: AppSettings | undefined;
  let stage: TaenggeuStage | null = null;
  let stagePromise: Promise<void> | null = null;
  let visible = false;
  let disposed = false;
  let busy = false;
  let appliedKey = '';

  const isPresetLocked = (presetId: string): boolean =>
    Array.from(selectElement.options).some((option) => option.value === presetId && option.disabled);

  const selectPreset = (preset: BuiltinPreset): void => {
    if (busy || isPresetLocked(preset.presetId)) return;
    selectElement.value = preset.presetId;
    void onSelectPreset(preset);
  };

  const stepPreset = (delta: -1 | 1): void => {
    if (busy) return;
    const unlocked = BUILTIN_PRESETS.filter((p) => !isPresetLocked(p.presetId));
    if (unlocked.length === 0) return;
    const currentId = latestSettings?.activePreset;
    const idx = unlocked.findIndex((p) => p.presetId === currentId);
    const nextIdx = idx === -1
      ? (delta > 0 ? 0 : unlocked.length - 1)
      : (idx + delta + unlocked.length) % unlocked.length;
    selectPreset(unlocked[nextIdx]);
  };

  // Build C-style Compact 3D Showcase Card
  const card = document.createElement('div');
  card.className = 'skin-preview-card';

  const stageWrap = document.createElement('div');
  stageWrap.className = 'skin-preview-stage-wrap';

  const stageViewport = document.createElement('div');
  stageViewport.className = 'skin-preview-stage';
  stageViewport.setAttribute('role', 'img');

  const topbar = document.createElement('div');
  topbar.className = 'skin-preview-topbar';

  const titlePill = document.createElement('div');
  titlePill.className = 'skin-preview-title-pill';
  const liveDot = document.createElement('i');
  liveDot.className = 'skin-preview-live-dot';
  liveDot.setAttribute('aria-hidden', 'true');
  const skinTitle = document.createElement('strong');
  skinTitle.className = 'skin-preview-title';
  skinTitle.id = 'skin-preview-name';
  const tagPill = document.createElement('span');
  tagPill.className = 'skin-preview-tag';
  titlePill.append(liveDot, skinTitle, tagPill);

  const workshopBtn = document.createElement('button');
  workshopBtn.type = 'button';
  workshopBtn.id = 'appearance-open-workshop';
  workshopBtn.className = 'skin-preview-workshop-btn';
  const workshopLabel = document.createElement('span');
  workshopLabel.dataset.i18n = 'myWorkshop';
  const workshopArrow = document.createElement('span');
  workshopArrow.setAttribute('aria-hidden', 'true');
  workshopArrow.textContent = '↗';
  workshopBtn.append(workshopLabel, workshopArrow);
  workshopBtn.addEventListener('click', () => void openWorkshop().catch(console.error));

  topbar.append(titlePill, workshopBtn);

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'skin-carousel-btn skin-carousel-prev';
  prevBtn.textContent = '‹';
  prevBtn.addEventListener('click', () => stepPreset(-1));

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'skin-carousel-btn skin-carousel-next';
  nextBtn.textContent = '›';
  nextBtn.addEventListener('click', () => stepPreset(1));

  const dragHint = document.createElement('span');
  dragHint.className = 'skin-preview-drag-hint';
  dragHint.dataset.i18n = 'skinPreviewDragHint';

  const stageToolbar = document.createElement('div');
  stageToolbar.className = 'skin-preview-toolbar';

  const postureGroup = document.createElement('div');
  postureGroup.className = 'skin-preview-posture';
  postureGroup.setAttribute('role', 'group');

  const standBtn = document.createElement('button');
  standBtn.type = 'button';
  standBtn.className = 'skin-preview-chip';
  standBtn.dataset.i18n = 'standing';
  standBtn.addEventListener('click', () => {
    onChangePosture('standing');
    stage?.setPosture('standing');
  });

  const sitBtn = document.createElement('button');
  sitBtn.type = 'button';
  sitBtn.className = 'skin-preview-chip';
  sitBtn.dataset.i18n = 'sitting';
  sitBtn.addEventListener('click', () => {
    onChangePosture('sitting');
    stage?.setPosture('sitting');
  });

  postureGroup.append(standBtn, sitBtn);

  const resetViewBtn = document.createElement('button');
  resetViewBtn.type = 'button';
  resetViewBtn.className = 'skin-preview-chip skin-preview-reset';
  resetViewBtn.dataset.i18n = 'skinPreviewResetView';
  resetViewBtn.addEventListener('click', () => {
    stage?.resetCameraView();
  });

  stageToolbar.append(postureGroup, resetViewBtn);
  stageWrap.append(stageViewport, topbar, prevBtn, nextBtn, dragHint, stageToolbar);
  card.append(stageWrap);
  previewHost.replaceChildren(card);

  // Build A-style 4x2 Compact Capsule Bar
  const grid = document.createElement('div');
  grid.className = 'skin-pill-grid';
  grid.setAttribute('role', 'radiogroup');
  cardsHost.replaceChildren(grid);

  const presetPills = new Map<string, HTMLButtonElement>();
  for (const preset of BUILTIN_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'skin-pill';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', 'false');
    btn.dataset.presetId = preset.presetId;

    const colors = resolveSwatchColors(preset.slots);
    const dot = document.createElement('span');
    dot.className = 'skin-pill-dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.style.background = colors.shell;
    dot.style.boxShadow = `inset 0 0 0 1.5px ${colors.body}`;

    const name = document.createElement('span');
    name.className = 'skin-pill-name';
    name.dataset.i18n = preset.presetId;

    const lock = createLockIcon();

    btn.append(dot, name, lock);
    btn.addEventListener('click', () => selectPreset(preset));
    presetPills.set(preset.presetId, btn);
    grid.append(btn);
  }

  // Custom skin capsule (shown only when a custom Workshop look is active)
  const customPill = document.createElement('button');
  customPill.type = 'button';
  customPill.className = 'skin-pill skin-pill-custom';
  customPill.setAttribute('role', 'radio');
  customPill.setAttribute('aria-checked', 'false');
  customPill.hidden = true;

  const customDot = document.createElement('span');
  customDot.className = 'skin-pill-dot';
  customDot.setAttribute('aria-hidden', 'true');

  const customTitle = document.createElement('span');
  customTitle.className = 'skin-pill-name';
  customTitle.dataset.i18n = 'customSkin';

  customPill.append(customDot, customTitle);
  customPill.addEventListener('click', () => {
    void openWorkshop().catch(console.error);
  });
  grid.append(customPill);

  let offscreen = windowsRendering;
  const observer = windowsRendering ? new IntersectionObserver(([entry]) => {
    offscreen = !entry.isIntersecting;
    if (visible && !offscreen) ensureStage();
    syncPaused();
  }) : null;
  observer?.observe(stageViewport);

  function syncStageState(): void {
    if (offscreen || !visible || document.hidden || !stage || !latestSettings) return;
    const preview = toPreviewSettings(latestSettings);
    const key = JSON.stringify({
      fpsCap: preview.fpsCap,
      activePreset: preview.activePreset,
      bodyVariant: preview.bodyVariant,
      slots: preview.slots,
      tints: preview.tints,
      keyboardLayout: preview.keyboardLayout,
      cameraPreset: preview.cameraPreset,
      posture: preview.posture,
      musicHeadphones: preview.musicHeadphones,
    });
    if (key === appliedKey) return;
    appliedKey = key;
    void stage.applySettings(preview).then(() => {
      if (disposed || !stage || !latestSettings) return;
      stage.applyTints(latestSettings);
      stage.setCameraPreset(latestSettings.cameraPreset);
      stage.setPosture(latestSettings.posture);
      stage.setMusicPlaying(latestSettings.musicHeadphones);
    }).catch(console.error);
  }

  function syncPaused(): void {
    stage?.setPaused(offscreen || !visible || document.hidden);
    syncStageState();
  }

  function ensureStage(): void {
    if (offscreen || disposed || stage || stagePromise) return;
    stagePromise = createStage(stageViewport, { orbit: true, soundPreferences: false })
      .then((instance) => {
        if (disposed) {
          instance.dispose();
          return;
        }
        stage = instance;
        syncPaused();
      })
      .catch((error) => {
        console.warn('3D skin preview unavailable:', error);
      })
      .finally(() => {
        stagePromise = null;
      });
  }

  const onVisibilityChange = () => syncPaused();
  document.addEventListener('visibilitychange', onVisibilityChange);

  let lastHeadphoneKey = '';
  let lastCustomSwatchKey = '';

  function renderMeta(settings: AppSettings): void {
    const activeBuiltin = BUILTIN_PRESETS.find((p) => p.presetId === settings.activePreset);
    const isCustom = !activeBuiltin;

    skinTitle.textContent = activeBuiltin ? translate(activeBuiltin.presetId) : translate('customSkin');
    tagPill.textContent = activeBuiltin
      ? translate(`${activeBuiltin.presetId}.tag`)
      : translate('customSkin.tag');

    stageViewport.setAttribute(
      'aria-label',
      `${translate('skinPreview')}: ${skinTitle.textContent}`,
    );

    standBtn.setAttribute('aria-pressed', String(settings.posture === 'standing'));
    sitBtn.setAttribute('aria-pressed', String(settings.posture === 'sitting'));

    // Headphone color dots (rendered into #appearance-headphones in Appearance tab)
    const headphonesDots = document.getElementById('appearance-headphones');
    if (headphonesDots) {
      const overrides = settings.tints?.[HEADPHONE_PART_ID];
      const hpColors = headphonePart(settings.slots).tintChannels.map(
        (ch) => overrides?.[ch.id] ?? ch.defaultHex,
      );
      const hpKey = hpColors.join(',');
      if (hpKey !== lastHeadphoneKey) {
        lastHeadphoneKey = hpKey;
        headphonesDots.setAttribute('aria-label', hpKey.replaceAll(',', ' / '));
        headphonesDots.setAttribute('role', 'img');
        headphonesDots.replaceChildren(
          ...hpColors.map((hex) => {
            const dot = document.createElement('i');
            dot.style.background = hex;
            dot.title = hex.toUpperCase();
            return dot;
          }),
        );
      }
    }

    // Update 4x2 skin capsules
    for (const [presetId, btn] of presetPills) {
      const locked = isPresetLocked(presetId);
      btn.disabled = selectElement.disabled || locked;
      const lockIcon = btn.querySelector<HTMLElement>('.skin-pill-lock');
      if (lockIcon) lockIcon.hidden = !locked;
      const active = presetId === settings.activePreset;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    }

    customPill.hidden = !isCustom;
    customPill.classList.toggle('is-active', isCustom);
    customPill.setAttribute('aria-checked', String(isCustom));
    if (isCustom) {
      const colors = resolveSwatchColors(settings.slots, settings.tints);
      const swatchKey = `${colors.body}|${colors.shell}`;
      if (swatchKey !== lastCustomSwatchKey) {
        lastCustomSwatchKey = swatchKey;
        customDot.style.background = colors.shell;
        customDot.style.boxShadow = `inset 0 0 0 1.5px ${colors.body}`;
      }
    }
  }

  return {
    update(settings: AppSettings) {
      latestSettings = settings;
      renderMeta(settings);
      if (visible) ensureStage();
      syncStageState();
    },
    setTranslator(nextTranslate: (key: string) => string) {
      translate = nextTranslate;
      grid.setAttribute('aria-label', translate('currentSkin'));
      postureGroup.setAttribute('aria-label', translate('posture'));
      prevBtn.setAttribute('aria-label', translate('prevSkin'));
      nextBtn.setAttribute('aria-label', translate('nextSkin'));
      if (latestSettings) renderMeta(latestSettings);
    },
    setVisible(nextVisible: boolean) {
      visible = nextVisible;
      if (visible) ensureStage();
      syncPaused();
    },
    setBusy(nextBusy: boolean) {
      busy = nextBusy;
      prevBtn.disabled = busy;
      nextBtn.disabled = busy;
      for (const btn of presetPills.values()) btn.disabled = busy || isPresetLocked(btn.dataset.presetId!);
    },
    dispose() {
      disposed = true;
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stage?.dispose();
      stage = null;
    },
  };
}
