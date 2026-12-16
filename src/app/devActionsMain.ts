import { mountFocusPet } from './focusPet';
import type { MusicMode } from '../state/petStateMachine';
import { HEADPHONE_PART_ID, headphonePart } from '../workshop/headphonePalette';
import { TaenggeuScene } from '../engine/scene/TaenggeuScene';
import { defaultSettings } from '../platform/bridge';
import type { AppSettings, ExpressionId, SoundProfileId, Zone } from '../state/types';
import { BUILTIN_PRESETS } from '../workshop/catalog';

const stageHost = document.getElementById('stage-host') as HTMLElement;
const feedbackLayer = document.getElementById('feedback-layer') as HTMLElement;

const teleState = document.getElementById('tele-state') as HTMLElement;
const teleExpression = document.getElementById('tele-expression') as HTMLElement;
const teleGesture = document.getElementById('tele-gesture') as HTMLElement;
const teleZone = document.getElementById('tele-zone') as HTMLElement;
const teleStroke = document.getElementById('tele-stroke') as HTMLElement;
const teleAudio = document.getElementById('tele-audio') as HTMLElement;

const presetSelect = document.querySelector<HTMLSelectElement>('#dev-preset')!;
const autoPalette = document.querySelector<HTMLButtonElement>('[data-music-palette="auto"]')!;
for (const preset of BUILTIN_PRESETS) {
  presetSelect.add(new Option(preset.name, preset.presetId));
  const button = autoPalette.cloneNode(false) as HTMLButtonElement;
  button.dataset.musicPalette = preset.presetId;
  button.textContent = preset.name;
  button.classList.remove('active');
  button.setAttribute('aria-pressed', 'false');
  autoPalette.parentElement!.append(button);
}
const btnPosture = document.getElementById('btn-posture') as HTMLButtonElement;
const btnResetCam = document.getElementById('btn-reset-cam') as HTMLButtonElement;

const actHead = document.getElementById('act-head') as HTMLButtonElement;
const actCheek = document.getElementById('act-cheek') as HTMLButtonElement;
const actBelly = document.getElementById('act-belly') as HTMLButtonElement;
const actSurprised = document.getElementById('act-surprised') as HTMLButtonElement;
const actTyping = document.getElementById('act-typing') as HTMLButtonElement;
const actSleep = document.getElementById('act-sleep') as HTMLButtonElement;

const btnSoundToggle = document.getElementById('btn-sound-toggle') as HTMLButtonElement;
const sndSingleKey = document.getElementById('snd-single-key') as HTMLButtonElement;
const sndRhythmKeys = document.getElementById('snd-rhythm-keys') as HTMLButtonElement;
const sndMouseClick = document.getElementById('snd-mouse-click') as HTMLButtonElement;
const sndInteraction = document.getElementById('snd-interaction') as HTMLButtonElement;
const sliderKbVol = document.getElementById('slider-kb-vol') as HTMLInputElement;
const sliderFxVol = document.getElementById('slider-fx-vol') as HTMLInputElement;
const valKbVol = document.getElementById('val-kb-vol') as HTMLElement;
const valFxVol = document.getElementById('val-fx-vol') as HTMLElement;

let settings: AppSettings = {
  ...defaultSettings(),
  soundEnabled: true,
  keyboardVolume: 1,
  interactionVolume: 0.65,
  soundProfile: 'cream',
  showKeyBubbles: true,
  showMouseClickHints: true,
};

let powerSaveSleep = false;

const scene = new TaenggeuScene(stageHost, { orbit: true, soundPreferences: true });
scene.setStrokingEnabled(true);

async function syncSettings(): Promise<void> {
  await scene.applySettings(settings);
}

function spawnInputBubble(text: string, kind: 'key' | 'mouse', target?: { kind: 'mouse' } | { kind: 'key'; vk: number }): void {
  const bubble = document.createElement('span');
  bubble.dataset.kind = kind;
  bubble.textContent = text;
  const anchor = scene.getFeedbackAnchor(target);
  bubble.style.left = `${(anchor.x * 100).toFixed(1)}%`;
  bubble.style.top = `${(anchor.y * 100).toFixed(1)}%`;
  bubble.style.setProperty('--drift-x', `${((Math.random() - 0.5) * 26).toFixed(1)}px`);
  feedbackLayer.append(bubble);
  window.setTimeout(() => bubble.remove(), kind === 'mouse' ? 800 : 880);
}

function ensureAwakeForAction(): void {
  scene.setForcedExpression('auto');
  if (powerSaveSleep) {
    powerSaveSleep = false;
    scene.setPowerSave(false);
    actSleep.setAttribute('aria-pressed', 'false');
    actSleep.classList.remove('active');
  }
}

const focusPet = mountFocusPet(stageHost, scene, () => 'zh-CN', () => powerSaveSleep || document.hidden, async () => false);
const teleFocus = document.getElementById('tele-focus')!;
const focusLabels = {
  running: '专注中', paused: '已暂停', off: '关', complete: '完成欢呼',
  enter: '挺身点头', think: '歪头思考', water: '口渴吐舌', stretch: '伸懒腰', eyes: '闭目养神',
  'water-done': '咕嘟喝水', 'stretch-done': '活动弹跳', 'eyes-done': '惬意微笑',
};
for (const id of ['start', 'toggle', 'stop', 'complete', 'think', 'water-done', 'water', 'stretch', 'eyes'] as const) {
  document.getElementById('focus-' + id)!.onclick = () => {
    ensureAwakeForAction();
    if (id === 'start') focusPet.command('25');
    else if (id === 'toggle' || id === 'stop') focusPet.command(id);
    else if (id === 'think' || id === 'water-done') {
      focusPet.hide();
      scene.playFocusMotion(id);
    } else focusPet.preview(id);
  };
}

// Direct 3D canvas click -> raycast zoned pet
let downPos: { x: number; y: number } | null = null;
stageHost.addEventListener('pointerdown', (e) => {
  downPos = { x: e.clientX, y: e.clientY };
});
stageHost.addEventListener('pointerup', (e) => {
  if (!downPos) return;
  const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  downPos = null;
  if (dist < 5) {
    ensureAwakeForAction();
    scene.triggerDirectPet(e);
  }
});

const teleMusic = document.getElementById('tele-music')!;
const musicLabels = { off: '关', normal: '普通听歌', taeyeon: '泰妍紫海彩蛋' };
let musicMode: MusicMode = 'off';
let musicBpm = 100;

function musicOptions(attribute: string, change: (value: string) => void): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>(`[data-music-${attribute}]`);
  for (const button of buttons) {
    button.addEventListener('click', () => {
      for (const option of buttons) {
        option.classList.toggle('active', option === button);
        option.setAttribute('aria-pressed', String(option === button));
      }
      change(button.getAttribute(`data-music-${attribute}`)!);
    });
  }
}

const simulate = document.getElementById('simulate-beat')!;
let simulation: number | undefined;
function stopSimulation() {
  window.clearInterval(simulation);
  simulation = undefined;
  simulate.classList.remove('active');
  simulate.setAttribute('aria-pressed', 'false');
  scene.setAudioBeat(null);
}
simulate.addEventListener('click', () => {
  if (simulation !== undefined) return stopSimulation();
  if (musicMode === 'off') document.querySelector<HTMLButtonElement>('[data-music-mode="normal"]')!.click();
  simulate.classList.add('active');
  simulate.setAttribute('aria-pressed', 'true');
  let tick = 0;
  simulation = window.setInterval(() => {
    const energy = (.7 + .3 * Math.sin(tick / 18)) * Math.exp(-(tick % 10) / 3);
    scene.setAudioBeat({ bpm: 120, beat: tick % 10 === 0, energy });
    tick++;
  }, 50);
});

musicOptions('mode', value => {
  if (value === 'off') stopSimulation();
  musicMode = value as MusicMode;
  if (musicMode !== 'off') ensureAwakeForAction();
  scene.setMusicMode(musicMode, musicBpm);
});
musicOptions('bpm', value => {
  stopSimulation();
  musicBpm = Number(value);
  scene.setMusicMode(musicMode, musicBpm);
});
musicOptions('palette', value => {
  const tints = { ...settings.tints };
  if (value === 'auto') delete tints[HEADPHONE_PART_ID];
  else {
    const preset = BUILTIN_PRESETS.find(p => p.presetId === value);
    if (!preset) return;
    const channels = headphonePart(preset.slots).tintChannels;
    tints[HEADPHONE_PART_ID] = Object.fromEntries(channels.map(c => [c.id, c.defaultHex]));
  }
  settings = { ...settings, tints };
  void syncSettings();
});

// Stage footer controls
async function selectPreset(presetId: string): Promise<void> {
  const preset = BUILTIN_PRESETS.find((p) => p.presetId === presetId) ?? BUILTIN_PRESETS[0];
  settings = {
    ...settings,
    activePreset: preset.presetId,
    slots: { ...preset.slots },
  };

  await syncSettings();
}

presetSelect.value = settings.activePreset;
presetSelect.addEventListener('change', () => void selectPreset(presetSelect.value));

btnPosture.addEventListener('click', () => {
  const next = settings.posture === 'standing' ? 'sitting' : 'standing';
  settings = { ...settings, posture: next };
  btnPosture.textContent = next === 'sitting' ? '姿态：坐姿' : '姿态：站姿';
  scene.setPosture(next);
});

btnResetCam.addEventListener('click', () => {
  scene.resetCameraView();
});

// 1. Zoned interactions
const actStroke = document.getElementById('act-stroke') as HTMLButtonElement;
actStroke.addEventListener('click', () => {
  ensureAwakeForAction();
  actStroke.disabled = true;
  const start = performance.now();
  function rub(now: number): void {
    const elapsed = now - start;
    scene.sampleStroke('head', 20 * Math.sin(elapsed * Math.PI / 360), 0);
    if (elapsed < 2200) requestAnimationFrame(rub);
    else actStroke.disabled = false;
  }
  requestAnimationFrame(rub);
});

actHead.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerDirectPet('head');
});

actCheek.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerDirectPet('cheek');
});

document.getElementById('act-feet')!.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerDirectPet('feet');
});

actBelly.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerDirectPet('belly');
});

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-preview]')) {
  button.addEventListener('click', () => {
    ensureAwakeForAction();
    scene.setForcedExpression(button.dataset.preview as ExpressionId);
  });
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-taps]')) {
  button.addEventListener('click', () => {
    // Enter and leave preview to clear the preceding demo's tap history.
    scene.setForcedExpression('idle');
    ensureAwakeForAction();
    for (let i = 0; i < Number(button.dataset.taps); i++) scene.triggerDirectPet('head');
  });
}

actSurprised.addEventListener('click', () => {
  ensureAwakeForAction();
  const points: Array<[number, number]> = [
    [0.18, 0.5],
    [0.82, 0.5],
    [0.18, 0.5],
    [0.82, 0.5],
    [0.5, 0.5],
  ];
  let index = 0;
  const stepShake = () => {
    const point = points[index++];
    if (!point) return;
    scene.triggerMouseMove(point[0], point[1]);
    if (index < points.length) {
      requestAnimationFrame(stepShake);
    }
  };
  requestAnimationFrame(stepShake);
});

let typingTimers: number[] = [];
actTyping.addEventListener('click', () => {
  ensureAwakeForAction();
  for (const id of typingTimers) window.clearTimeout(id);
  typingTimers = [];
  const vks = [65, 74, 83, 75, 68, 76, 70, 32]; // A J S K D L F Space
  vks.forEach((vk, idx) => {
    const downId = window.setTimeout(() => {
      scene.triggerKeyDown(vk, false);
      const label = scene.getKeyBubbleLabel(vk, true);
      if (label) spawnInputBubble(label, 'key', { kind: 'key', vk });
    }, idx * 85);
    const upId = window.setTimeout(() => {
      scene.triggerKeyUp(vk);
    }, idx * 85 + 65);
    typingTimers.push(downId, upId);
  });
});

actSleep.addEventListener('click', () => {
  scene.setForcedExpression('auto');
  powerSaveSleep = !powerSaveSleep;
  scene.setPowerSave(powerSaveSleep);
  void focusPet.tick();
  actSleep.setAttribute('aria-pressed', String(powerSaveSleep));
  actSleep.classList.toggle('active', powerSaveSleep);
});

// 2. Idle gestures
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-gesture]')) {
  btn.addEventListener('click', () => {
    ensureAwakeForAction();
    const g = Number(btn.dataset.gesture) as 0 | 1 | 2 | 3;
    scene.triggerIdleGesture(g);
  });
}

// 3. Audio & Volume Lab
function updateAudioLabels(): void {
  btnSoundToggle.textContent = settings.soundEnabled ? '音效：开' : '音效：关';
  btnSoundToggle.setAttribute('aria-pressed', String(settings.soundEnabled));
  btnSoundToggle.classList.toggle('primary', settings.soundEnabled);
  valKbVol.textContent = `${Math.round(settings.keyboardVolume * 100)}%`;
  valFxVol.textContent = `${Math.round(settings.interactionVolume * 100)}%`;
}

btnSoundToggle.addEventListener('click', () => {
  settings = { ...settings, soundEnabled: !settings.soundEnabled };
  updateAudioLabels();
  void syncSettings();
});

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-sound-profile]')) {
  btn.addEventListener('click', () => {
    const profile = btn.dataset.soundProfile as SoundProfileId;
    settings = { ...settings, soundProfile: profile };
    for (const item of document.querySelectorAll<HTMLButtonElement>('[data-sound-profile]')) {
      item.classList.toggle('active', item === btn);
    }
    scene.setSoundProfile(profile);
    void syncSettings();
    scene.playSound('key', -1);
  });
}

sndSingleKey.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerKeyDown(65, false);
  spawnInputBubble('A', 'key', { kind: 'key', vk: 65 });
  window.setTimeout(() => scene.triggerKeyUp(65), 70);
});

let rhythmTimers: number[] = [];
sndRhythmKeys.addEventListener('click', () => {
  ensureAwakeForAction();
  for (const id of rhythmTimers) window.clearTimeout(id);
  rhythmTimers = [];
  const pattern = [
    { delay: 0, vk: 65 },
    { delay: 110, vk: 83 },
    { delay: 220, vk: 68 },
    { delay: 390, vk: 74 },
    { delay: 500, vk: 75 },
    { delay: 670, vk: 76 },
  ];
  for (const step of pattern) {
    const d = window.setTimeout(() => {
      scene.triggerKeyDown(step.vk, false);
      const label = scene.getKeyBubbleLabel(step.vk, true);
      if (label) spawnInputBubble(label, 'key', { kind: 'key', vk: step.vk });
    }, step.delay);
    const u = window.setTimeout(() => scene.triggerKeyUp(step.vk), step.delay + 65);
    rhythmTimers.push(d, u);
  }
});

sndMouseClick.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerMouseClick();
  spawnInputBubble('Click', 'mouse', { kind: 'mouse' });
});

const interactionKinds: Array<'pet' | 'cheek' | 'bubble' | 'grumpy' | 'surprised' | 'sparkle'> = [
  'pet', 'cheek', 'bubble', 'grumpy', 'surprised', 'sparkle',
];
let interactionIdx = 0;
sndInteraction.addEventListener('click', () => {
  const kind = interactionKinds[interactionIdx % interactionKinds.length];
  interactionIdx++;
  scene.playSound(kind);
  const nextKind = interactionKinds[interactionIdx % interactionKinds.length];
  sndInteraction.textContent = `互动音效 (${nextKind})`;
});

sliderKbVol.addEventListener('input', () => {
  settings = { ...settings, keyboardVolume: Number(sliderKbVol.value) / 100 };
  updateAudioLabels();
  void syncSettings();
});

sliderFxVol.addEventListener('input', () => {
  settings = { ...settings, interactionVolume: Number(sliderFxVol.value) / 100 };
  updateAudioLabels();
  void syncSettings();
});

// Telemetry polling loop (~12fps DOM sync)
const ZONE_LABELS: Record<Zone, string> = {
  head: '头顶 (head)',
  cheek: '脸颊 (cheek)',
  belly: '肚子 (belly)',
  feet: '小脚 (feet)',
};

const GESTURE_LABELS: Record<string, string> = {
  none: '静息 (none)',
  glance: '侧目张望 (glance)',
  yawn: '打哈欠 (yawn)',
  stretch: '伸懒腰 (stretch)',
  hum: '哼歌晃脑 (hum)',
};

let lastTeleAt = 0;
function updateTelemetry(now: number): void {
  requestAnimationFrame(updateTelemetry);
  if (now - lastTeleAt < 80) return;
  lastTeleAt = now;
  const t = scene.getDevTelemetry();
  teleMusic.textContent = t.musicMode === 'off' ? '关'
    : `${musicLabels[t.musicMode]} · ${t.musicPaused ? '暂停' : t.musicBpm + ' BPM'}${t.headphones ? ' · 已佩戴' : ''}`;
  teleFocus.textContent = focusLabels[t.focusMotion ?? focusPet.status()];
  teleState.textContent = t.state;
  teleExpression.textContent = t.moodOverride ? `${t.expression} (${t.moodOverride})` : t.expression;
  teleGesture.textContent = GESTURE_LABELS[t.idleGesture] ?? t.idleGesture;
  teleZone.textContent = t.lastHitZone
    ? t.lastHitHeight !== null
      ? `${ZONE_LABELS[t.lastHitZone]} · y=${t.lastHitHeight.toFixed(2)}`
      : ZONE_LABELS[t.lastHitZone]
    : '未点击';
  teleStroke.textContent = t.lastStrokeZone
    ? `${t.lastStrokeZone === 'head' ? '摸头' : t.lastStrokeZone === 'feet' ? '挠小脚' : '抚摸'} #${t.strokeCount}`
    : '未触发';
  teleAudio.textContent = `${t.soundProfile} · ${Math.round(settings.keyboardVolume * 100)}%/${Math.round(settings.interactionVolume * 100)}%`;
}

updateAudioLabels();
void syncSettings();
requestAnimationFrame(updateTelemetry);
