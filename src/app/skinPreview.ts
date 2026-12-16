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
    fpsCap: 60,
  };
}

function createCheckBadge(): HTMLSpanElement {
  const badge = document.createElement('span');
  badge.className = 'skin-card-check';
  badge.setAttribute('aria-hidden', 'true');
  badge.innerHTML =
    '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5L6.5 11.5L12.5 4.5"/></svg>';
  return badge;
}

function createEggEmblem(colors: { body: string; shell: string; accent: string }): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.className = 'skin-card-emblem';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = `
    <svg viewBox="0 0 36 42" width="32" height="38">
      <path d="M18 3C11.2 3 5.5 12.2 5.5 22.8C5.5 31.8 10.6 38.5 18 38.5C25.4 38.5 30.5 31.8 30.5 22.8C30.5 12.2 24.8 3 18 3Z" fill="${colors.body}" stroke="#7c6655" stroke-width="1.6"/>
      <path d="M6.2 25.5L10.5 23L14.2 26.2L18 22.8L21.8 26.2L25.5 23L29.8 25.5C29.2 33 24.4 38.5 18 38.5C11.6 38.5 6.8 33 6.2 25.5Z" fill="${colors.shell}" stroke="#7c6655" stroke-width="1.3" stroke-linejoin="round"/>
      <circle cx="13.8" cy="18.2" r="1.4" fill="#3e3128"/>
      <circle cx="22.2" cy="18.2" r="1.4" fill="#3e3128"/>
      <circle cx="29" cy="9" r="4" fill="${colors.accent}" stroke="#fffaf2" stroke-width="1.4"/>
    </svg>
  `;
  return wrap;
}

export function createSkinPreview(options: SkinPreviewOptions): SkinPreviewHandle {
  const { previewHost, cardsHost, selectElement, onSelectPreset, onChangePosture } = options;

  let translate = (key: string) => key;
  let latestSettings: AppSettings | undefined;
  let stage: TaenggeuStage | null = null;
  let stagePromise: Promise<void> | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let visible = false;
  let disposed = false;
  let busy = false;
  let appliedKey = '';

  // Build Showcase Card DOM
  const card = document.createElement('div');
  card.className = 'skin-preview-card';

  const stageWrap = document.createElement('div');
  stageWrap.className = 'skin-preview-stage-wrap';

  const stageViewport = document.createElement('div');
  stageViewport.className = 'skin-preview-stage';
  stageViewport.setAttribute('role', 'img');

  const liveBadge = document.createElement('span');
  liveBadge.className = 'skin-preview-live-badge';
  const liveDot = document.createElement('i');
  liveDot.setAttribute('aria-hidden', 'true');
  const liveText = document.createElement('span');
  liveText.dataset.i18n = 'skinPreview';
  liveBadge.append(liveDot, liveText);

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
  stageWrap.append(stageViewport, liveBadge, dragHint, stageToolbar);

  const meta = document.createElement('div');
  meta.className = 'skin-preview-meta';

  const metaTop = document.createElement('div');
  metaTop.className = 'skin-preview-meta-top';

  const tagPill = document.createElement('span');
  tagPill.className = 'skin-preview-tag';

  const skinTitle = document.createElement('h3');
  skinTitle.className = 'skin-preview-title';
  skinTitle.id = 'skin-preview-name';

  const skinSubtitle = document.createElement('p');
  skinSubtitle.className = 'skin-preview-subtitle';

  const headphonesRow = document.createElement('div');
  headphonesRow.className = 'skin-preview-headphones';
  const headphonesLabel = document.createElement('span');
  headphonesLabel.className = 'skin-preview-hp-label';
  headphonesLabel.dataset.i18n = 'myHeadphones';
  const headphonesDots = document.createElement('span');
  headphonesDots.className = 'my-colors';
  headphonesDots.id = 'appearance-headphones';
  headphonesRow.append(headphonesLabel, headphonesDots);

  metaTop.append(tagPill, skinTitle, skinSubtitle, headphonesRow);

  const workshopBtn = document.createElement('button');
  workshopBtn.type = 'button';
  workshopBtn.id = 'appearance-open-workshop';
  workshopBtn.className = 'skin-preview-workshop-btn';
  const workshopIcon = document.createElement('span');
  workshopIcon.setAttribute('aria-hidden', 'true');
  workshopIcon.innerHTML =
    '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 3.5L16.5 7.5L7.5 16.5H3.5V12.5L12.5 3.5Z"/><path d="M10.5 5.5L14.5 9.5"/></svg>';
  const workshopLabel = document.createElement('span');
  workshopLabel.dataset.i18n = 'openSkinWorkshop';
  workshopBtn.append(workshopIcon, workshopLabel);
  workshopBtn.addEventListener('click', () => void openWorkshop().catch(console.error));

  meta.append(metaTop, workshopBtn);
  card.append(stageWrap, meta);
  previewHost.replaceChildren(card);

  // Build Skin Card Grid
  const grid = document.createElement('div');
  grid.className = 'skin-card-grid';
  grid.setAttribute('role', 'radiogroup');
  cardsHost.replaceChildren(grid);

  const presetCards = new Map<string, HTMLButtonElement>();
  for (const preset of BUILTIN_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'skin-card';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', 'false');
    btn.dataset.presetId = preset.presetId;

    const colors = resolveSwatchColors(preset.slots);
    const head = document.createElement('div');
    head.className = 'skin-card-head';

    const emblem = createEggEmblem(colors);
    const tag = document.createElement('span');
    tag.className = 'skin-card-tag';
    tag.dataset.i18n = `${preset.presetId}.tag`;

    head.append(emblem, tag, createCheckBadge());

    const title = document.createElement('strong');
    title.className = 'skin-card-title';
    title.dataset.i18n = preset.presetId;

    const subtitle = document.createElement('small');
    subtitle.className = 'skin-card-subtitle';
    subtitle.dataset.i18n = `${preset.presetId}.subtitle`;

    const swatches = document.createElement('div');
    swatches.className = 'skin-card-swatches';
    swatches.setAttribute('aria-hidden', 'true');
    for (const hex of [colors.body, colors.shell, colors.accent, colors.keyboard]) {
      const dot = document.createElement('i');
      dot.style.background = hex;
      swatches.append(dot);
    }

    btn.append(head, title, subtitle, swatches);
    btn.addEventListener('click', () => {
      if (busy) return;
      selectElement.value = preset.presetId;
      void onSelectPreset(preset);
    });
    presetCards.set(preset.presetId, btn);
    grid.append(btn);
  }

  // Custom skin status card (shown when a custom Workshop look is active)
  const customCard = document.createElement('button');
  customCard.type = 'button';
  customCard.className = 'skin-card skin-card-custom';
  customCard.setAttribute('role', 'radio');
  customCard.setAttribute('aria-checked', 'false');
  customCard.hidden = true;

  const customHead = document.createElement('div');
  customHead.className = 'skin-card-head';
  const customEmblemHost = document.createElement('span');
  customEmblemHost.className = 'skin-card-emblem-host';
  const customTag = document.createElement('span');
  customTag.className = 'skin-card-tag';
  customTag.dataset.i18n = 'customSkin.tag';
  customHead.append(customEmblemHost, customTag, createCheckBadge());

  const customTitle = document.createElement('strong');
  customTitle.className = 'skin-card-title';
  customTitle.dataset.i18n = 'customSkin';

  const customSubtitle = document.createElement('small');
  customSubtitle.className = 'skin-card-subtitle';
  customSubtitle.dataset.i18n = 'customSkin.subtitle';

  const customSwatches = document.createElement('div');
  customSwatches.className = 'skin-card-swatches';
  customSwatches.setAttribute('aria-hidden', 'true');

  customCard.append(customHead, customTitle, customSubtitle, customSwatches);
  customCard.addEventListener('click', () => {
    void openWorkshop().catch(console.error);
  });
  grid.append(customCard);

  function syncStageState(): void {
    if (!stage || !latestSettings) return;
    const preview = toPreviewSettings(latestSettings);
    const key = JSON.stringify({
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
    stage?.setPaused(!visible || document.hidden);
  }

  function ensureStage(): void {
    if (disposed || stage || stagePromise) return;
    stagePromise = createStage(stageViewport, { orbit: true, soundPreferences: false })
      .then((instance) => {
        if (disposed) {
          instance.dispose();
          return;
        }
        stage = instance;
        resizeObserver = new ResizeObserver(() => {
          if (visible && !document.hidden) stage?.resize();
        });
        resizeObserver.observe(stageViewport);
        syncStageState();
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
    skinSubtitle.textContent = activeBuiltin
      ? translate(`${activeBuiltin.presetId}.subtitle`)
      : translate('customSkin.subtitle');

    stageViewport.setAttribute(
      'aria-label',
      `${translate('skinPreview')}: ${skinTitle.textContent}`,
    );

    standBtn.setAttribute('aria-pressed', String(settings.posture === 'standing'));
    sitBtn.setAttribute('aria-pressed', String(settings.posture === 'sitting'));

    // Headphone color dots
    const overrides = settings.tints?.[HEADPHONE_PART_ID];
    const hpColors = headphonePart(settings.slots.bodyFinish).tintChannels!.map(
      (ch) => overrides?.[ch.id] ?? ch.defaultHex,
    );
    const hpKey = hpColors.join(',');
    if (hpKey !== lastHeadphoneKey) {
      lastHeadphoneKey = hpKey;
      headphonesDots.replaceChildren(
        ...hpColors.map((hex) => {
          const dot = document.createElement('i');
          dot.style.background = hex;
          return dot;
        }),
      );
    }

    // Update skin cards
    for (const [presetId, btn] of presetCards) {
      const locked = Array.from(selectElement.options).some(option => option.value === presetId && option.disabled);
      btn.disabled = selectElement.disabled || locked;
      btn.querySelector('.skin-card-tag')!.textContent = locked ? translate('skinLocked') : translate(`${presetId}.tag`);
      const active = presetId === settings.activePreset;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    }

    customCard.hidden = !isCustom;
    customCard.classList.toggle('is-active', isCustom);
    customCard.setAttribute('aria-checked', String(isCustom));
    if (isCustom) {
      const colors = resolveSwatchColors(settings.slots, settings.tints);
      const swatchKey = `${colors.body}|${colors.shell}|${colors.accent}|${colors.keyboard}`;
      if (swatchKey !== lastCustomSwatchKey) {
        lastCustomSwatchKey = swatchKey;
        customEmblemHost.replaceChildren(createEggEmblem(colors));
        customSwatches.replaceChildren(
          ...[colors.body, colors.shell, colors.accent, colors.keyboard].map((hex) => {
            const dot = document.createElement('i');
            dot.style.background = hex;
            return dot;
          }),
        );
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
      if (latestSettings) renderMeta(latestSettings);
    },
    setVisible(nextVisible: boolean) {
      visible = nextVisible;
      if (visible) ensureStage();
      syncPaused();
      if (visible) stage?.resize();
    },
    setBusy(nextBusy: boolean) {
      busy = nextBusy;
      for (const btn of presetCards.values()) btn.disabled = busy;
    },
    dispose() {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resizeObserver?.disconnect();
      resizeObserver = null;
      stage?.dispose();
      stage = null;
    },
  };
}
