import { copy, preference, type Field } from './focusCopy';
import { habits } from '../state/focus';
import type { Language } from '../i18n';

export function mountFocusSettings() {
  const panel = document.createElement('section');
  panel.id = 'focus-settings';
  panel.className = 'settings-section';
  panel.innerHTML = '<h2><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M10 6v4l3 2"/></svg><span data-i18n="focusReminders"></span></h2><div class="settings-panel"></div>';
  document.querySelector('#sound-controls')!.parentElement!.after(panel);
  const rows = (['custom', ...habits] as Field[]).map(field => {
    const pref = preference(field);
    const row = document.createElement('div');
    row.className = 'settings-row focus-row';
    row.innerHTML = '<label><input type="checkbox"> <span></span></label><label><input type="number" min="1" max="240" required> <span></span></label>';
    const [toggle, input] = row.querySelectorAll('input');
    toggle.hidden = field === 'custom';
    toggle.setAttribute('role', 'switch');
    row.firstElementChild!.className = 'settings-toggle';
    row.firstElementChild!.append(toggle);
    toggle.checked = pref.enabled;
    toggle.onchange = () => {
      localStorage.setItem(pref.key + '.enabled', String(toggle.checked));
      window.dispatchEvent(new Event('taenggeu:option-edit'));
    };
    window.addEventListener('taenggeu:preferences-restored',()=>{
      toggle.checked=preference(field).enabled;
      if(document.activeElement!==input) input.value=String(preference(field).minutes);
    });
    input.value = String(pref.minutes);
    input.onchange = () => {
      if (input.validity.valid) localStorage.setItem(pref.key, input.value);
      input.value = String(preference(field).minutes);
      window.dispatchEvent(new Event('taenggeu:option-edit'));
    };
    panel.lastElementChild!.append(row);
    return (t: typeof copy[Language]) => {
      const [name, unit] = row.querySelectorAll('span');
      name.textContent = field === 'custom' ? t.focus : t[field];
      unit.textContent = t.unit;
      input.setAttribute('aria-label', name.textContent + ' · ' + t.unit);
    };
  });
  return (language: Language) => {
    const t = copy[language];
    rows.forEach(render => render(t));
  };
}
