import { TaenggeuScene } from '../engine/scene/TaenggeuScene';
import type { Language } from '../i18n';
import { createDesktopTranslator } from '../i18n/desktop';
import { defaultSettings } from '../platform/bridge';
import type { AppSettings, SoundProfileId } from '../state/types';
import { BUILTIN_PRESETS } from '../workshop/catalog';

const stageHost = document.getElementById('stage-host') as HTMLElement;
const feedbackLayer = document.getElementById('feedback-layer') as HTMLElement;
const silencePill = document.getElementById('silence-pill') as HTMLElement;

const teleState = document.getElementById('tele-state') as HTMLElement;
const teleExpression = document.getElementById('tele-expression') as HTMLElement;
const teleGesture = document.getElementById('tele-gesture') as HTMLElement;
const teleZone = document.getElementById('tele-zone') as HTMLElement;
const teleAudio = document.getElementById('tele-audio') as HTMLElement;

const btnPresetFresh = document.getElementById('btn-preset-fresh') as HTMLButtonElement;
const btnPresetBaked = document.getElementById('btn-preset-baked') as HTMLButtonElement;
const btnPosture = document.getElementById('btn-posture') as HTMLButtonElement;
const btnResetCam = document.getElementById('btn-reset-cam') as HTMLButtonElement;

const actHead = document.getElementById('act-head') as HTMLButtonElement;
const actCheek = document.getElementById('act-cheek') as HTMLButtonElement;
const actBelly = document.getElementById('act-belly') as HTMLButtonElement;
const actGrumpy = document.getElementById('act-grumpy') as HTMLButtonElement;
const actSurprised = document.getElementById('act-surprised') as HTMLButtonElement;
const actTyping = document.getElementById('act-typing') as HTMLButtonElement;
const actSleep = document.getElementById('act-sleep') as HTMLButtonElement;

const toggleFullscreenQuiet = document.getElementById('toggle-fullscreen-quiet') as HTMLInputElement;
const togglePrivacy = document.getElementById('toggle-privacy') as HTMLInputElement;
const greetingStatus = document.getElementById('greeting-status') as HTMLElement;

const btnSoundToggle = document.getElementById('btn-sound-toggle') as HTMLButtonElement;
const sndSingleKey = document.getElementById('snd-single-key') as HTMLButtonElement;
const sndRhythmKeys = document.getElementById('snd-rhythm-keys') as HTMLButtonElement;
const sndMouseClick = document.getElementById('snd-mouse-click') as HTMLButtonElement;
const sndInteraction = document.getElementById('snd-interaction') as HTMLButtonElement;
const sliderKbVol = document.getElementById('slider-kb-vol') as HTMLInputElement;
const sliderFxVol = document.getElementById('slider-fx-vol') as HTMLInputElement;
const valKbVol = document.getElementById('val-kb-vol') as HTMLElement;
const valFxVol = document.getElementById('val-fx-vol') as HTMLElement;

let currentLang: Language = 'zh-CN';
let translate = createDesktopTranslator(currentLang);
let settings: AppSettings = {
  ...defaultSettings(),
  language: currentLang,
  soundEnabled: true,
  keyboardVolume: 1,
  interactionVolume: 0.65,
  soundProfile: 'cream',
  showKeyBubbles: true,
  showMouseClickHints: true,
};

let powerSaveSleep = false;
let privacyActive = false;
let fullscreenQuiet = false;
let greetingTimer: number | undefined;

const scene = new TaenggeuScene(stageHost, { orbit: true, soundPreferences: true });

async function syncSettings(): Promise<void> {
  await scene.applySettings(settings);
}

function removeGreetingBubble(): void {
  if (greetingTimer) {
    window.clearTimeout(greetingTimer);
    greetingTimer = undefined;
  }
  feedbackLayer.querySelector('[data-kind="greeting"]')?.remove();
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

function setGreetingStatus(message: string, mode: 'neutral' | 'ok' | 'blocked' = 'neutral'): void {
  greetingStatus.textContent = message;
  greetingStatus.classList.remove('ok', 'blocked');
  if (mode !== 'neutral') greetingStatus.classList.add(mode);
}

function syncSilenceIndicators(): void {
  const blocked = fullscreenQuiet || privacyActive;
  silencePill.classList.toggle('hidden', !blocked);
  if (privacyActive) {
    silencePill.textContent = '隐私捂眼静默中';
  } else if (fullscreenQuiet) {
    silencePill.textContent = '模拟全屏静默拦截中';
  }
  if (blocked) removeGreetingBubble();
}

function ensureAwakeForAction(): void {
  if (powerSaveSleep) {
    powerSaveSleep = false;
    scene.setPowerSave(false);
    actSleep.setAttribute('aria-pressed', 'false');
    actSleep.classList.remove('active');
  }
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
    scene.triggerDirectPet(e);
  }
});

// Stage footer controls
async function selectPreset(presetId: string): Promise<void> {
  const preset = BUILTIN_PRESETS.find((p) => p.presetId === presetId) ?? BUILTIN_PRESETS[0];
  settings = {
    ...settings,
    activePreset: preset.presetId,
    slots: { ...preset.slots },
    tints: {},
  };
  btnPresetFresh.classList.toggle('active', preset.presetId === 'classic-fresh-taenggeu');
  btnPresetBaked.classList.toggle('active', preset.presetId === 'baked-egg-official');
  await syncSettings();
}

btnPresetFresh.addEventListener('click', () => void selectPreset('classic-fresh-taenggeu'));
btnPresetBaked.addEventListener('click', () => void selectPreset('baked-egg-official'));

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
actHead.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerDirectPet('head');
});

actCheek.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerDirectPet('cheek');
});

actBelly.addEventListener('click', () => {
  ensureAwakeForAction();
  scene.triggerDirectPet('belly');
});

actGrumpy.addEventListener('click', () => {
  ensureAwakeForAction();
  for (let i = 0; i < 4; i++) {
    scene.triggerDirectPet('head');
  }
});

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
  powerSaveSleep = !powerSaveSleep;
  scene.setPowerSave(powerSaveSleep);
  actSleep.setAttribute('aria-pressed', String(powerSaveSleep));
  actSleep.classList.toggle('active', powerSaveSleep);
  if (powerSaveSleep) removeGreetingBubble();
});

// 2. Idle gestures
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-gesture]')) {
  btn.addEventListener('click', () => {
    ensureAwakeForAction();
    const g = Number(btn.dataset.gesture) as 0 | 1 | 2 | 3;
    scene.triggerIdleGesture(g);
  });
}

// 3. Time-of-day greetings & silence interception
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
  btn.addEventListener('click', () => {
    currentLang = btn.dataset.lang as Language;
    translate = createDesktopTranslator(currentLang);
    settings = { ...settings, language: currentLang };
    for (const item of document.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
      item.classList.toggle('active', item === btn);
    }
    setGreetingStatus(`已切换语言为 ${currentLang}，可点击时段问候测试气泡。`);
  });
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-greeting]')) {
  btn.addEventListener('click', () => {
    const slot = btn.dataset.greeting as 'morning' | 'noon' | 'evening' | 'night';
    if (fullscreenQuiet) {
      removeGreetingBubble();
      setGreetingStatus(`已拦截 [${slot}] 问候：当前开启了「模拟全屏/静默拦截」。`, 'blocked');
      return;
    }
    if (privacyActive) {
      removeGreetingBubble();
      setGreetingStatus(`已拦截 [${slot}] 问候：当前处于「隐私捂眼」模式。`, 'blocked');
      return;
    }
    if (powerSaveSleep) {
      removeGreetingBubble();
      setGreetingStatus(`已拦截 [${slot}] 问候：当前处于「打盹/节能」状态。`, 'blocked');
      return;
    }
    removeGreetingBubble();
    const text = translate(slot);
    const bubble = document.createElement('span');
    bubble.dataset.kind = 'greeting';
    bubble.textContent = text;
    feedbackLayer.append(bubble);
    scene.playSound('bubble');
    setGreetingStatus(`已弹出 [${currentLang} · ${slot}] 问候气泡：“${text}”`, 'ok');
    greetingTimer = window.setTimeout(() => {
      bubble.remove();
      greetingTimer = undefined;
    }, 4000);
  });
}

toggleFullscreenQuiet.addEventListener('change', () => {
  fullscreenQuiet = toggleFullscreenQuiet.checked;
  syncSilenceIndicators();
  setGreetingStatus(
    fullscreenQuiet
      ? '已开启全屏静默拦截：此时触发任何时段问候都会被静默拦截。'
      : '已关闭全屏静默拦截，可正常弹出时段问候。',
    fullscreenQuiet ? 'blocked' : 'neutral',
  );
});

togglePrivacy.addEventListener('change', () => {
  privacyActive = togglePrivacy.checked;
  scene.setPrivacy(privacyActive);
  syncSilenceIndicators();
  setGreetingStatus(
    privacyActive
      ? '已开启隐私捂眼：互动与时段问候均已静默。'
      : '已关闭隐私捂眼。',
    privacyActive ? 'blocked' : 'neutral',
  );
});

// 4. Audio & Volume Lab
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
const ZONE_LABELS: Record<'head' | 'cheek' | 'belly', string> = {
  head: '头顶 (head)',
  cheek: '脸颊 (cheek)',
  belly: '肚子 (belly)',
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
  teleState.textContent = t.state;
  teleExpression.textContent = t.moodOverride ? `${t.expression} (${t.moodOverride})` : t.expression;
  teleGesture.textContent = GESTURE_LABELS[t.idleGesture] ?? t.idleGesture;
  teleZone.textContent = t.lastHitZone
    ? t.lastHitHeight !== null
      ? `${ZONE_LABELS[t.lastHitZone]} · y=${t.lastHitHeight.toFixed(2)}`
      : ZONE_LABELS[t.lastHitZone]
    : '未点击';
  teleAudio.textContent = `${currentLang} · ${t.soundProfile} · ${Math.round(settings.keyboardVolume * 100)}%/${Math.round(settings.interactionVolume * 100)}%`;
}

updateAudioLabels();
void syncSettings();
requestAnimationFrame(updateTelemetry);
