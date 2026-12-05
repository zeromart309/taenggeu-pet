import '../camera-selector.css';
import { CAMERA_PRESETS, getCameraPresetSpec, normalizeCameraPreset } from '../engine/cameraPresets';
import type { CameraPresetId } from '../state/types';

export interface CameraSelectorOptions {
  labelKey: string;
  onChange: (preset: CameraPresetId) => void;
}

export interface CameraSelectorHandle {
  element: HTMLElement;
  setValue: (preset: CameraPresetId) => void;
  setTranslator: (translate: (key: string) => string) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STAGE_W = 220;
const STAGE_H = 152;
const CENTER_X = 110;
const CENTER_Y = 78;

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

export function createCameraSelector(options: CameraSelectorOptions): CameraSelectorHandle {
  let current: CameraPresetId = 'classic-desk';
  let hovered: CameraPresetId | null = null;
  let translate = (key: string) => key;

  const root = document.createElement('div');
  root.className = 'cam-selector';

  const header = document.createElement('div');
  header.className = 'cam-selector-head';

  const label = document.createElement('span');
  label.className = 'cam-selector-label';
  label.dataset.i18n = options.labelKey;

  const currentBadge = document.createElement('span');
  currentBadge.className = 'cam-selector-active';
  currentBadge.setAttribute('aria-live', 'polite');

  header.append(label, currentBadge);

  const stage = document.createElement('div');
  stage.className = 'cam-gizmo-stage';
  stage.setAttribute('role', 'radiogroup');
  stage.setAttribute('aria-label', translate(options.labelKey));

  const svg = svgEl('svg', {
    class: 'cam-gizmo-svg',
    viewBox: `0 0 ${STAGE_W} ${STAGE_H}`,
    'aria-hidden': 'true',
  });

  // Perspective desk orbital rings & elevation arc.
  svg.append(
    svgEl('ellipse', {
      class: 'cam-orbit-outer',
      cx: CENTER_X,
      cy: CENTER_Y,
      rx: 84,
      ry: 56,
    }),
    svgEl('ellipse', {
      class: 'cam-orbit-inner',
      cx: CENTER_X,
      cy: CENTER_Y,
      rx: 56,
      ry: 35,
    }),
    svgEl('line', {
      class: 'cam-axis',
      x1: CENTER_X - 88,
      y1: CENTER_Y,
      x2: CENTER_X + 88,
      y2: CENTER_Y,
    }),
    svgEl('line', {
      class: 'cam-axis',
      x1: CENTER_X,
      y1: 16,
      x2: CENTER_X,
      y2: STAGE_H - 12,
    }),
  );

  // Camera sight cone pointing from active/hovered node toward Taenggeu.
  const sightCone = svgEl('polygon', { class: 'cam-sight-cone', points: '' });
  const sightLine = svgEl('line', { class: 'cam-sight-line', x1: CENTER_X, y1: CENTER_Y, x2: CENTER_X, y2: CENTER_Y });
  svg.append(sightCone, sightLine);

  // Center miniature desk + Taenggeu orientation emblem (facing downward = front).
  const centerGroup = svgEl('g', { class: 'cam-center-emblem' });
  centerGroup.append(
    // Keyboard bar in front (+Z = down on radar)
    svgEl('rect', { class: 'cam-mini-kb', x: CENTER_X - 8, y: CENTER_Y + 6, width: 26, height: 8, rx: 2.5 }),
    // The mouse sits at negative X in world space, to the right when viewed from the front.
    svgEl('ellipse', { class: 'cam-mini-mouse', cx: CENTER_X - 15, cy: CENTER_Y + 10.5, rx: 4.5, ry: 5.5 }),
    // Taenggeu egg silhouette
    svgEl('ellipse', { class: 'cam-mini-egg', cx: CENTER_X, cy: CENTER_Y - 5, rx: 11.5, ry: 13.5 }),
    // Custard bottom shell hint
    svgEl('path', {
      class: 'cam-mini-shell',
      d: `M ${CENTER_X - 10.5} ${CENTER_Y + 1} Q ${CENTER_X} ${CENTER_Y + 10} ${CENTER_X + 10.5} ${CENTER_Y + 1} L ${CENTER_X + 6} ${CENTER_Y + 6.5} L ${CENTER_X - 6} ${CENTER_Y + 6.5} Z`,
    }),
    // Eyes facing down (+Z) to make front vs back obvious
    svgEl('circle', { class: 'cam-mini-eye', cx: CENTER_X - 3.8, cy: CENTER_Y - 2, r: 1.5 }),
    svgEl('circle', { class: 'cam-mini-eye', cx: CENTER_X + 3.8, cy: CENTER_Y - 2, r: 1.5 }),
  );
  svg.append(centerGroup);
  stage.append(svg);

  const nodeButtons = new Map<CameraPresetId, HTMLButtonElement>();
  const chipButtons = new Map<CameraPresetId, HTMLButtonElement>();

  const grid = document.createElement('div');
  grid.className = 'cam-preset-grid';
  grid.setAttribute('role', 'radiogroup');

  const labelFor = (presetId: CameraPresetId) => {
    const spec = getCameraPresetSpec(presetId);
    return translate(spec.label);
  };

  const updateBeam = (targetId: CameraPresetId) => {
    const spec = getCameraPresetSpec(targetId);
    const sx = (spec.radarX / 100) * STAGE_W;
    const sy = (spec.radarY / 100) * STAGE_H;
    const dx = CENTER_X - sx;
    const dy = CENTER_Y - sy;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const halfSpread = spec.elevation === 'top' ? 14 : 16;
    const endX = CENTER_X - (dx / len) * 14;
    const endY = CENTER_Y - (dy / len) * 14;
    const p1x = (endX + nx * halfSpread).toFixed(1);
    const p1y = (endY + ny * halfSpread).toFixed(1);
    const p2x = (endX - nx * halfSpread).toFixed(1);
    const p2y = (endY - ny * halfSpread).toFixed(1);
    sightCone.setAttribute('points', `${sx.toFixed(1)},${sy.toFixed(1)} ${p1x},${p1y} ${p2x},${p2y}`);
    sightLine.setAttribute('x1', sx.toFixed(1));
    sightLine.setAttribute('y1', sy.toFixed(1));
    sightLine.setAttribute('x2', endX.toFixed(1));
    sightLine.setAttribute('y2', endY.toFixed(1));
  };

  const syncVisualState = () => {
    const activeText = labelFor(hovered ?? current);
    currentBadge.textContent = activeText;
    currentBadge.classList.toggle('is-preview', hovered !== null && hovered !== current);
    updateBeam(hovered ?? current);

    for (const spec of CAMERA_PRESETS) {
      const isSelected = spec.id === current;
      const isHover = spec.id === hovered;
      const text = labelFor(spec.id);

      const node = nodeButtons.get(spec.id)!;
      node.setAttribute('aria-checked', String(isSelected));
      node.setAttribute('aria-label', text);
      node.title = text;
      node.tabIndex = isSelected ? 0 : -1;
      node.classList.toggle('is-active', isSelected);
      node.classList.toggle('is-hover', isHover);

      const chip = chipButtons.get(spec.id)!;
      chip.setAttribute('aria-checked', String(isSelected));
      chip.tabIndex = isSelected ? 0 : -1;
      chip.classList.toggle('is-active', isSelected);
      chip.classList.toggle('is-hover', isHover);
      const chipLabel = chip.querySelector('span')!;
      if (chipLabel.textContent !== text) chipLabel.textContent = text;
    }
  };

  const selectPreset = (preset: CameraPresetId) => {
    const normalized = normalizeCameraPreset(preset);
    if (normalized === current) return;
    current = normalized;
    syncVisualState();
    options.onChange(normalized);
  };

  const handleGroupKeydown = (event: KeyboardEvent, buttons: Map<CameraPresetId, HTMLButtonElement>) => {
    const idx = CAMERA_PRESETS.findIndex((spec) => spec.id === current);
    let nextIdx: number | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (idx + 1) % CAMERA_PRESETS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (idx - 1 + CAMERA_PRESETS.length) % CAMERA_PRESETS.length;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = CAMERA_PRESETS.length - 1;
    }
    if (nextIdx === undefined) return;
    event.preventDefault();
    const nextId = CAMERA_PRESETS[nextIdx].id;
    selectPreset(nextId);
    buttons.get(nextId)?.focus();
  };

  for (const spec of CAMERA_PRESETS) {
    // 3D orbit node button
    const node = document.createElement('button');
    node.type = 'button';
    node.className = `cam-node cam-elev-${spec.elevation}`;
    node.dataset.cameraNode = spec.id;
    node.setAttribute('role', 'radio');
    node.style.left = `${spec.radarX}%`;
    node.style.top = `${spec.radarY}%`;

    const dot = document.createElement('span');
    dot.className = 'cam-node-dot';
    node.append(dot);

    node.addEventListener('click', () => selectPreset(spec.id));
    node.addEventListener('pointerenter', () => {
      hovered = spec.id;
      syncVisualState();
    });
    node.addEventListener('pointerleave', () => {
      if (hovered === spec.id) hovered = null;
      syncVisualState();
    });
    node.addEventListener('keydown', (e) => handleGroupKeydown(e, nodeButtons));
    nodeButtons.set(spec.id, node);
    stage.append(node);

    // Readable angle chip button
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'cam-chip';
    chip.dataset.cameraChip = spec.id;
    chip.setAttribute('role', 'radio');

    const pip = document.createElement('i');
    pip.className = `cam-chip-pip cam-elev-${spec.elevation}`;
    pip.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    chip.append(pip, text);

    chip.addEventListener('click', () => selectPreset(spec.id));
    chip.addEventListener('pointerenter', () => {
      hovered = spec.id;
      syncVisualState();
    });
    chip.addEventListener('pointerleave', () => {
      if (hovered === spec.id) hovered = null;
      syncVisualState();
    });
    chip.addEventListener('keydown', (e) => handleGroupKeydown(e, chipButtons));
    chipButtons.set(spec.id, chip);
    grid.append(chip);
  }

  root.append(header, stage, grid);
  syncVisualState();

  return {
    element: root,
    setValue: (preset) => {
      current = normalizeCameraPreset(preset);
      syncVisualState();
    },
    setTranslator: (nextTranslate) => {
      translate = nextTranslate;
      const groupTitle = translate(options.labelKey);
      label.textContent = groupTitle;
      stage.setAttribute('aria-label', groupTitle);
      grid.setAttribute('aria-label', groupTitle);
      syncVisualState();
    },
  };
}
