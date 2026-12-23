import type { Translate } from '../i18n';
import { channelName, options, parsePreferences, preferenceKey, type Report } from '../engine/renderPolicy';

export function bindRenderSettings(t: Translate) {
  const host = document.getElementById('display-controls')!;
  host.insertAdjacentHTML('afterend', `
    <details class="settings-details">
      <summary data-i18n="render_advanced"></summary>
      <div class="settings-details-body">
        <div class="settings-panel" id="render-controls"></div>
        <div class="settings-panel" id="render-rules">
          <div class="settings-row"><small data-i18n="render_hint"></small></div>
        </div>
      </div>
    </details>`);
  const rules = document.getElementById('render-rules')!;
  const controls = document.getElementById('render-controls')!;
  const prefs = parsePreferences(localStorage.getItem(preferenceKey));
  const save = () => {
    localStorage.setItem(preferenceKey, JSON.stringify(prefs));
    window.dispatchEvent(new Event('taenggeu:option-edit'));
  };
  window.addEventListener('taenggeu:preferences-restored',()=>{
    Object.assign(prefs,parsePreferences(localStorage.getItem(preferenceKey)));
    apps.value = prefs.apps;
    for(const key of Object.keys(options) as (keyof typeof options)[])
      (document.getElementById('render-'+key) as HTMLSelectElement).value=prefs[key];
  });
  for (const key of Object.keys(options) as (keyof typeof options)[]) {
    const row = document.createElement('label');
    row.className = 'settings-row';
    const name = document.createElement('span');
    name.dataset.i18n = 'render_' + key;
    const select = document.createElement('select');
    select.id = 'render-' + key;
    for (const value of options[key]) {
      const opt = new Option(value + (key === 'dpr' ? '×' : ' FPS'), value);
      if (!Number(value)) opt.dataset.i18n = 'render_' + value;
      select.add(opt);
    }
    select.value = prefs[key];
    select.onchange = () => {
      Object.assign(prefs, { [key]: select.value });
      save();
    };
    row.append(name, select);
    (key === 'mode' ? host : ['battery', 'remote'].includes(key) ? rules : controls).append(row);
  }
  rules.insertAdjacentHTML('beforeend', `
    <label class="settings-row"><span data-i18n="render_apps"></span>
    <input maxlength="512" placeholder="game.exe, editor.exe" style="max-width:55%;min-width:0"></label>`);
  const apps = rules.querySelector('input')!;
  apps.value = prefs.apps;
  apps.onchange = () => { prefs.apps = apps.value; save(); };

  const row = document.createElement('div');
  row.className = 'settings-row';
  row.innerHTML = '<small style="overflow-wrap:anywhere;white-space:pre-line"></small><button type="button" data-i18n="render_copy" disabled></button>';
  rules.append(row);
  const output = row.querySelector('small')!;
  const copy = row.querySelector('button')!;
  copy.style.flexShrink = '0';
  copy.style.maxWidth = '40%';
  let latest: Report | undefined;
  let received = 0;
  function render() {
    if (!latest) { output.textContent = t('render_wait'); return; }
    const r = latest;
    output.textContent = [
      t('render_' + r.mode) + ' · ' + t('render_' + r.reason) + (r.saving ? ' · ' + t('powerSaveFullscreen') : ''),
      r.fps + ' FPS / ≤ ' + r.cap + ' · ' + r.resolution + ' · AA ' + t(r.aa ? 'render_on' : 'render_off'),
      'WebGL · ' + t('render_' + r.kind) + ' · ' + (r.name || '—'),
      'WebView2 ' + (r.version || '—'),
    ].join('\n');
    copy.disabled = false;
  }
  copy.onclick = async () => {
    if (!latest) return;
    // Allow-list fields. Omit adapter strings, application names and paths.
    const { mode, reason, kind, fps, cap, resolution, aa, saving, version } = latest;
    try {
      await navigator.clipboard.writeText(JSON.stringify({ mode, reason, WebGL: kind, fps, cap, resolution, aa, saving,
        WebView2: version.match(/^[\d.]+/)?.[0] }));
      copy.textContent = t('render_copied');
    } catch { copy.textContent = t('render_failed'); }
    window.setTimeout(() => { copy.textContent = t('render_copy'); }, 1800);
  };
  const channel = new BroadcastChannel(channelName);
  channel.onmessage = ({ data }) => {
    received = performance.now();
    latest = data;
    render();
  };
  const request = () => {
    if (document.hidden || !row.getClientRects().length) return;
    if (latest && performance.now() - received > 3500) {
      latest = undefined;
      copy.disabled = true;
      render();
    }
    channel.postMessage('sample');
  };
  rules.closest('details')!.addEventListener('toggle', request);
  window.setInterval(request, 1000);
  request();
  return render;
}
