// Instrument only the disposable git archives created by compare.ps1.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const root = process.argv[2];
if (!existsSync(join(root, '.render-archive')) || existsSync(join(root, '.git'))) throw Error('Expected disposable archive');
function patch(file, changes) {
  const path = join(root, file);
  let text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  for (const [from, to] of changes) {
    if (!text.includes(from)) throw Error('Missing probe anchor in ' + file + ': ' + from);
    text = text.replace(from, () => to);
  }
  writeFileSync(path, text);
}

// A private identifier and isolated config avoid touching the installed app.
// No startup repair, network update, elevation or shared instance lock.
patch('src-tauri/tauri.conf.json', [['"com.taenggeu.pet"', '"com.taenggeu.measure"']]);
patch('src-tauri/src/main.rs', [['#[cfg(windows)]', '#[cfg(any())]']]);
patch('src-tauri/src/config.rs', [['    app.path()\n        .app_config_dir()', '    std::env::var_os("PET_PROBE").map(PathBuf::from).unwrap_or_else(|| app.path()\n        .app_config_dir()'],
  ['join("taenggeu-pet"))\n}', 'join("taenggeu-pet")))\n}']]);
patch('src-tauri/src/lib.rs', [
  ['#[cfg(windows)]\n            if let Err(error) = win_autostart::repair_existing()', '#[cfg(any())]\n            if let Err(error) = win_autostart::repair_existing()'],
  ['updater::start_background_update_check(handle.clone());', ''],
  ['windows_elevation::startup_ready();', ''],
  ['updater::startup_ready();', ''],
  ['tauri::generate_handler![', 'tauri::generate_handler![render_probe,'],
  ['pub fn run() {', `
#[tauri::command]
fn render_probe(window: tauri::WebviewWindow, data: Option<serde_json::Value>) -> Result<String, String> {
    let root = std::path::PathBuf::from(std::env::var_os("PET_PROBE").ok_or("missing probe directory")?);
    if let Some(mut data) = data {
        data["window"] = serde_json::json!(window.hwnd().map_err(|e| e.to_string())?.0 as isize);
        data["webview2"] = serde_json::json!(tauri::webview_version().ok());
        let mut out = std::fs::OpenOptions::new().create(true).append(true)
            .open(root.join("frames.jsonl")).map_err(|e| e.to_string())?;
        use std::io::Write;
        writeln!(&mut out, "{}", data).map_err(|e| e.to_string())?;
    }
    Ok(std::fs::read_to_string(root.join("phase")).unwrap_or_default().trim().to_owned())
}

pub fn run() {`],
]);

const scene = 'src/engine/scene/TaenggeuScene.ts';
const candidate = readFileSync(join(root, scene), 'utf8').includes('private frameCap()');
const methods = `
  private probeFrames: number[] = [];
  private probeDrags = 0;
  private probeMoves = 0;
  private probeMusic = 0;
  private probePhase = '';
  private probeStart = 0;
  private async probe() {
    const phase = await probeInvoke<string>('render_probe', {data: null});
    if (phase && phase !== this.probePhase) {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const times = this.probeFrames;
      const now = performance.now();
      const data = {
        ended: this.probePhase, started: phase, elapsedMs: now - this.probeStart,
        frames: times.length, musicFrames: this.probeMusic, dragFrames: this.probeDrags,
        globalMoves: this.probeMoves, gaps: times.slice(1).map((t,i) => t - times[i]),
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
        contextLost: gl.isContextLost(), dpr: this.renderer.getPixelRatio(),
        width: gl.drawingBufferWidth, height: gl.drawingBufferHeight,
        aa: gl.getContextAttributes()?.antialias, shadows: this.renderer.shadowMap.enabled,
        realtime: this.renderer.shadowMap.autoUpdate, shadowType: this.renderer.shadowMap.type,
        particles: ${candidate ? 'this.particles.limit' : '16'},
        cap: ${candidate ? 'this.frameCap()' : 'this.latestSettings?.fpsCap ?? 60'},
        mode: ${candidate ? 'this.policy?.mode' : "'baseline'"},
      };
      this.probeStart = now;
      this.probeFrames = [];
      this.probeDrags = this.probeMoves = this.probeMusic = 0;
      this.probePhase = phase;
      this.stateMachine.onActivity();
      this.setMusicPlaying(phase === 'music' || phase === 'warmup');
      if (phase === 'syntheticDrag' || data.ended === 'syntheticDrag')
        this.setDragging(phase === 'syntheticDrag', 350, 0);
      await probeInvoke('render_probe', {data});
    }
    if (phase !== 'done') window.setTimeout(() => void this.probe(), 250);
  }
`;
patch(scene, [
  ['export class TaenggeuScene', "import { invoke as probeInvoke } from '@tauri-apps/api/core';\nexport class TaenggeuScene"],
  ['    this.clock.start();', "    this.clock.start();\n    if (container.id === 'pet-stage-host') void this.probe();"],
  ['  public dispose(): void {', methods + '\n  public dispose(): void {'],
  ['  public triggerMouseMove(nx: number, ny: number): void {', '  public triggerMouseMove(nx: number, ny: number): void {\n    this.probeMoves++;'],
  ['        this.renderer.render(this.scene, this.camera);', `        this.renderer.render(this.scene, this.camera);
        this.probeFrames.push(performance.now());
        if (snap.dragging) this.probeDrags++;
        if (snap.musicBeat !== null) this.probeMusic++;`],
]);
