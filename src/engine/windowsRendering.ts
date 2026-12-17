import { invoke } from '@tauri-apps/api/core';
import { channelName, identify, parsePreferences, preferenceKey, resolvePolicy, type Policy, type Report } from './renderPolicy.ts';

const native = '__TAURI_INTERNALS__' in window;
export const windowsRendering = native ? /^Win/.test(navigator.platform)
  : import.meta.env.DEV && new URLSearchParams(location.search).has('windowsRender');

export function monitorPet(context: () => WebGLRenderingContext, apply: (policy: Policy) => void,
  status: () => Pick<Report, 'cap' | 'saving'>) {
  const channel = new BroadcastChannel(channelName);
  // Count actual submissions over a rolling second, including time spent parked.
  const frames = new Float64Array(128).fill(-Infinity);
  let cursor = 0, version = '', generation = 0;
  let mouseWake: boolean | undefined;
  let lost = false;
  function onLost() {
    lost = true;
    frames.fill(-Infinity);
  }
  let prefs = parsePreferences(localStorage.getItem(preferenceKey));
  let device = identify(context());
  let environment = [false, false, false];
  let policy = resolvePolicy(prefs, device.kind);
  let timer: number | undefined;
  function configure() {
    const previous = context();
    if (previous.isContextLost()) return;
    previous.canvas.removeEventListener('webglcontextlost', onLost);
    lost = false;
    device = identify(previous);
    policy = resolvePolicy(prefs, device.kind, environment);
    apply(policy);
    // Changing MSAA replaces the canvas. A replacement can select another
    // adapter, so a software verdict must not stick to a new hardware context.
    if (previous !== context()) {
      device = identify(context());
      const next = resolvePolicy(prefs, device.kind, environment);
      if (next.mode !== policy.mode) {
        policy = next;
        apply(policy);
        device = identify(context());
      } else policy = next;
    }
    context().canvas.addEventListener('webglcontextlost', onLost);
    if (native && mouseWake !== policy.mouse) {
      mouseWake = policy.mouse;
      void invoke('set_mouse_wake', { enabled: mouseWake }).catch(() => { mouseWake = undefined; });
    }
  }
  async function poll(id: number, first: boolean) {
    if (!native) return;
    const apps = prefs.mode === 'auto' ? prefs.apps.split(/[,，]/).map(x => x.trim()).filter(Boolean) : [];
    const watch = prefs.mode === 'auto' && (apps.length || prefs.battery === 'on' || prefs.remote === 'on');
    if (!watch && !first) return;
    const result = await invoke<[boolean, boolean, boolean, string | null]>('render_environment',
      { apps, version: !version }).catch(() => null);
    if (id !== generation) return;
    version = result?.[3] || version;
    const next = result ? [result[0], result[1], result[2]] : [false, false, false];
    if (next.some((v, i) => v !== environment[i])) {
      environment = next;
      configure();
    }
    if (watch) timer = window.setTimeout(() => void poll(id, false), 3000);
  }
  function refresh(event?: StorageEvent) {
    if (event?.key && event.key !== preferenceKey) return;
    clearTimeout(timer);
    const next = parsePreferences(localStorage.getItem(preferenceKey));
    // Preserve active rules across unrelated edits and context restoration.
    if (next.apps !== prefs.apps) environment[2] = false;
    prefs = next;
    configure();
    void poll(++generation, true);
  }
  channel.onmessage = () => {
    const now = performance.now();
    const gl = context();
    const report: Report = {
      ...device, ...status(), mode: policy.mode, reason: policy.reason, version,
      aa: !!gl.getContextAttributes()?.antialias,
      resolution: gl.drawingBufferWidth + ' × ' + gl.drawingBufferHeight,
      fps: frames.reduce((sum, time) => sum + Number(time > now - 1000), 0),
    };
    channel.postMessage(report);
  };
  window.addEventListener('storage', refresh);
  refresh();
  return {
    rendered() { if (!lost) frames[cursor++ % frames.length] = performance.now(); },
    refresh,
    dispose() {
      generation++;
      clearTimeout(timer);
      window.removeEventListener('storage', refresh);
      context().canvas.removeEventListener('webglcontextlost', onLost);
      channel.close();
    },
  };
}
