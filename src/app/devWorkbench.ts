import './devWorkbench.css';
import type { TaenggeuStage } from '../engine/stage';
import type { TaenggeuScene } from '../engine/scene/TaenggeuScene';
import type { PreferencesPatch } from '../platform/bridge';
import type { AppSettings, ExpressionId, Zone } from '../state/types';
import type { Track } from '../state/music';
import { BUILTIN_PRESETS } from '../workshop/catalog';
import { HEADPHONE_PART_ID, headphonePart } from '../workshop/headphonePalette';
import type { mountFocusPet } from './focusPet';

interface Preview {
  unlock(id: string): void;
  stageHost: HTMLElement;
  scene: TaenggeuStage;
  focus: ReturnType<typeof mountFocusPet>;
  replayWelcome(): void;
  settings(): AppSettings;
  applyPresetById(id: string): Promise<void>;
  applyPreferences(patch: PreferencesPatch): Promise<void>;
  runAction(action: () => Promise<void>): Promise<void>;
  onPreviewState(state: 'idle' | 'privacy' | 'sleep'): void;
  playing(): Track | null;
  play(track: Track | null): void;
}

const expressions: Record<ExpressionId, string> = {
  auto: '自动', idle: '日常', closed: '闭眼', happy: '开心', cozy: '惬意',
  surprised: '惊讶', shy: '害羞', grumpy: '鼓气', heart: '爱心', 'broken-heart': '心碎',
  sad: '委屈', focused: '认真', thirsty: '口渴', gulp: '咕嘟',
};
const zones: Record<Zone, string> = { head: '头顶', cheek: '脸颊', belly: '肚子', feet: '小脚' };

export function mountWorkbench(app: Preview) {
  const { stageHost, focus, settings, runAction } = app;
  // createStage always constructs the 3D scene. Keep diagnostic methods out of the shared stage API.
  const scene = app.scene as TaenggeuScene;
  const root = document.createElement('main');
  root.className = 'bench';
  root.innerHTML = `
    <div class="preview">
      <header><span>状态 <b></b></span><span>表情 <b></b></span><span>分区 <b></b></span><span>BPM <b></b></span></header>
      <div class="viewport"></div>
      <footer>
        <p>轻点或滑过泰蛋互动 · 中键拖动保存视角 · 双击中键复位</p>
        <div class="tools"><select aria-label="官方皮肤"></select>
          <a href="/settings.html" target="_blank" rel="noopener">设置 ↗</a>
          <a href="/workshop.html" target="_blank" rel="noopener">工坊 ↗</a>
        </div>
      </footer>
    </div>
    <aside id="bench-panel"><nav aria-label="控制分组"></nav></aside>`;
  stageHost.before(root);
  root.querySelector('.viewport')!.append(stageHost);
  const panel = root.querySelector('aside')!;
  const tools = root.querySelector<HTMLElement>('.tools')!;
  const select = tools.querySelector('select')!;
  const stats = root.querySelectorAll('b');
  const sync: Array<() => void> = [];
  const button = (parent: Element, label: string, click: () => void | Promise<void>, active?: () => boolean) => {
    const el = document.createElement('button');
    el.textContent = label;
    el.onclick = () => void runAction(async () => { await click(); update(); });
    if (active) sync.push(() => {
      const value = String(active());
      if (el.getAttribute('aria-pressed') !== value) el.setAttribute('aria-pressed', value);
    });
    parent.append(el);
    return el;
  };
  const toggle = button(root.querySelector('header')!, '收起 ›', () => {
    panel.hidden = !panel.hidden;
    toggle.textContent = panel.hidden ? '展开 ‹' : '收起 ›';
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
  });
  toggle.setAttribute('aria-controls', panel.id);
  toggle.setAttribute('aria-expanded', 'true');
  select.add(new Option('自定义皮肤', ''));
  select.options[0].disabled = true;
  for (const p of BUILTIN_PRESETS) select.add(new Option(p.name, p.presetId));
  select.onchange = () => void runAction(() => app.applyPresetById(select.value));
  for (const posture of ['standing', 'sitting'] as const) {
    button(tools, posture === 'standing' ? '站姿' : '坐姿',
      () => app.applyPreferences({ posture }), () => settings().posture === posture);
  }
  button(tools, '复位视角', () => {
    scene.resetCameraView();
    return app.applyPreferences({ cameraPreset: settings().cameraPreset });
  });
  button(tools, '重播开箱与引导', () => { prepare(); app.replayWelcome(); });
  tools.append(...tools.querySelectorAll('a'));
  // Panel input must not trigger the desktop mouse or interrupt idle gestures.
  for (const area of [tools, panel, toggle]) {
    for (const event of ['pointerdown', 'pointermove', 'wheel', 'contextmenu']) {
      area.addEventListener(event, e => e.stopPropagation());
    }
    area.addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement ||
          ['Enter', ' ', 'Tab'].includes(e.key)) e.stopPropagation();
    });
  }

  let current = 0;
  const groups = ['互动 & 表情', '专注 & 提醒', '听歌 & 节拍', '音效'].map((label, i) => {
    const section = document.createElement('section');
    section.hidden = i !== current;
    panel.append(section);
    button(panel.querySelector('nav')!, label, () => {
      groups[current].hidden = true;
      current = i;
      section.hidden = false;
    }, () => current === i);
    return section;
  });
  function row(group: number, label: string, columns: number) {
    const heading = document.createElement('h2');
    heading.textContent = label;
    const grid = document.createElement('div');
    grid.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    groups[group].append(heading, grid);
    return grid;
  }

  let expression: ExpressionId = 'auto';
  let preview: 'idle' | 'privacy' | 'sleep' = 'idle';
  let stroke = 0;
  let sip = 0;
  function prepare(next: ExpressionId = 'auto') {
    cancelAnimationFrame(stroke);
    if (preview !== 'idle') {
      preview = 'idle';
      app.onPreviewState(preview);
    }
    expression = next;
    scene.setForcedExpression(next);
  }
  stageHost.addEventListener('pointerdown', e => {
    if (e.target instanceof HTMLCanvasElement) prepare();
  }, true);
  const touch = row(0, '分区互动', 5);
  for (const zone of Object.keys(zones) as Zone[]) {
    button(touch, zones[zone], () => { prepare(); scene.triggerDirectPet(zone); });
  }
  button(touch, '摸摸头', () => {
    prepare();
    const start = performance.now();
    function rub(now: number) {
      const ms = now - start;
      scene.sampleStroke('head', 20 * Math.sin(ms * Math.PI / 360), 0);
      if (ms < 2200) stroke = requestAnimationFrame(rub);
    }
    stroke = requestAnimationFrame(rub);
  });
  const faces = row(0, '表情预览', 5);
  for (const id of Object.keys(expressions) as ExpressionId[]) {
    button(faces, expressions[id], () => prepare(id), () => expression === id).title = id;
  }
  const gestures = row(0, '随机小动作', 4);
  for (const i of [0, 1, 2, 3] as const) {
    button(gestures, ['侧目', '打哈欠', '伸懒腰', '哼歌'][i], () => {
      prepare();
      scene.triggerIdleGesture(i);
    });
  }
  const quiet = row(0, '状态模拟', 2);
  for (const state of ['privacy', 'sleep'] as const) {
    button(quiet, state === 'privacy' ? '捂眼' : '睡眠', () => {
      const next = preview === state ? 'idle' : state;
      prepare();
      preview = next;
      app.onPreviewState(next);
    }, () => preview === state);
  }

  const albums = row(0, '模拟专辑解锁', 3);
  for (const [id, label] of Object.entries({ 'letter-to-myself': '伦敦蛋', weekend: '周末蛋', unspecial: '补丁蛋' })) {
    button(albums, label, () => app.unlock('album-' + id));
  }

  const timer = row(1, '番茄钟 · 25 分钟', 4);
  for (const action of ['25', 'toggle', 'complete', 'stop'] as const) {
    const el = button(timer, { '25': '开始', toggle: '暂停', complete: '完成', stop: '结束' }[action], () => {
      prepare();
      if (action === 'complete') focus.preview(action);
      else focus.command(action);
    });
    if (action === 'toggle') sync.push(() => {
      const label = focus.status() === 'paused' ? '继续' : '暂停';
      if (el.textContent !== label) el.textContent = label;
    });
  }
  const habits = row(1, '健康提醒', 3);
  for (const id of ['water', 'stretch', 'eyes'] as const) {
    button(habits, { water: '喝水', stretch: '久坐', eyes: '护眼' }[id], () => {
      prepare();
      clearTimeout(sip);
      focus.preview(id);
      if (id === 'water') sip = window.setTimeout(() => {
        if (focus.status() !== 'water') return;
        focus.hide();
        scene.playFocusMotion('water-done');
      }, 1800);
    });
  }

  let long = false;
  let beat: number | undefined;
  function stopBeat() {
    clearInterval(beat);
    beat = undefined;
    scene.setAudioBeat(null);
  }
  function song(stars = app.playing()?.isTaeyeon ?? false) {
    prepare();
    app.play({
      playing: true, isTaeyeon: stars, album: '',
      artist: stars ? 'TAEYEON' : 'Taenggeu',
      title: long ? 'A Long Walk Through the Golden Afternoon · Special Live Version' : stars ? 'INVU' : 'Latte',
    });
  }
  const modes = row(2, '听歌模式', 3);
  button(modes, '关闭', () => { stopBeat(); app.play(null); }, () => !app.playing());
  button(modes, '普通听歌', () => song(false), () => app.playing()?.isTaeyeon === false);
  button(modes, '泰妍彩蛋', () => song(true), () => !!app.playing()?.isTaeyeon);
  const titles = row(2, '歌曲贴纸', 2);
  for (const value of [false, true]) {
    button(titles, value ? '长歌名' : '短歌名', () => { long = value; return song(); }, () => long === value);
  }
  button(row(2, '实时鼓点', 1), '模拟 120 BPM', () => {
    if (beat !== undefined) return stopBeat();
    if (!app.playing()) song();
    const start = performance.now();
    let last = -1;
    beat = window.setInterval(() => {
      if (!app.playing()) return stopBeat();
      const phase = (performance.now() - start) / 500;
      const index = Math.floor(phase);
      scene.setAudioBeat({ bpm: 120, beat: index !== last, energy: Math.exp(-3 * (phase - index)) });
      last = index;
    }, 40);
  }, () => beat !== undefined);
  const colors = row(2, '耳机配色', 3);
  let palette = '';
  button(colors, '跟随皮肤', () => { palette = ''; scene.applyTints(settings()); }, () => !palette);
  for (const preset of BUILTIN_PRESETS) {
    const channels = headphonePart(preset.slots).tintChannels;
    const color = Object.fromEntries(channels.map(c => [c.id, c.defaultHex]));
    const el = button(colors, preset.name, () => {
      palette = preset.presetId;
      scene.applyTints({ ...settings(), tints: { ...settings().tints, [HEADPHONE_PART_ID]: color } });
    }, () => palette === preset.presetId);
    el.style.setProperty('--chip', color.shell);
  }

  const packs = row(3, '键盘音包', 3);
  for (const soundProfile of ['cream', 'walnut', 'thock'] as const) {
    button(packs, { cream: '奶油', walnut: '胡桃', thock: '麻将音' }[soundProfile],
      () => app.applyPreferences({ soundProfile }), () => soundProfile === settings().soundProfile);
  }
  for (const key of ['keyboardVolume', 'interactionVolume'] as const) {
    const keyboard = key === 'keyboardVolume';
    const label = keyboard ? '键盘音量' : '互动音量';
    const controls = row(3, label, 4);
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.setAttribute('aria-label', label);
    slider.oninput = () => void runAction(() => app.applyPreferences({ [key]: slider.valueAsNumber / 100 }));
    const output = document.createElement('output');
    sync.push(() => {
      const volume = Math.round(settings()[key] * 100);
      if (slider.valueAsNumber === volume && output.value) return;
      slider.valueAsNumber = volume;
      output.textContent = slider.value + '%';
    });
    controls.append(slider, output);
    button(controls, '试听', async () => {
      if (!settings().soundEnabled) await app.applyPreferences({ soundEnabled: true });
      scene.playSound(keyboard ? 'key' : 'pet');
    });
  }
  const sound = button(row(3, '试听时自动开启音效', 1), '', () =>
    app.applyPreferences({ soundEnabled: !settings().soundEnabled }), () => settings().soundEnabled);

  let previous: AppSettings | undefined;
  function update() {
    if (settings() !== previous) {
      previous = settings();
      palette = '';
      select.value = previous.activePreset;
      sound.textContent = previous.soundEnabled ? '关闭音效' : '开启音效';
    }
    const t = scene.getDevTelemetry();
    if (t.frames) {
      const { callbacks, timers, frames, interval } = t.frames;
      stats[0].title = `rAF ${callbacks} · timers ${timers} · step/draw ${frames} · Δ ${interval.toFixed(1)} ms`;
    }
    const values = [t.focusMotion ?? (t.idleGesture !== 'none' ? t.idleGesture : t.state),
      t.moodOverride ?? t.expression, t.lastHitZone ? zones[t.lastHitZone] : '—',
      t.musicMode === 'off' || t.musicPaused ? '—' : String(Math.round(t.musicBpm ?? 0))];
    stats.forEach((el, i) => { if (el.textContent !== values[i]) el.textContent = values[i]; });
    for (const fn of sync) fn();
  }
  update();
  window.setInterval(update, 150);
}
