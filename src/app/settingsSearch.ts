// Index localized labels only. Never copy user-entered text or account data into search.
export function bindSettingsSearch() {
  const dialog = document.querySelector<HTMLDialogElement>('#settings-search')!;
  const query = dialog.querySelector('input')!;
  const results = dialog.querySelector('div')!;
  const empty = dialog.querySelector('p')!;
  const tabs = document.querySelectorAll<HTMLButtonElement>('.settings-tabs [role=tab]:not([hidden])');
  const normalize = (s: string) => s.trim().toLocaleLowerCase().replace(/\s/g, '');
  function populate() {
    results.replaceChildren();
    const term = normalize(query.value);
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute('aria-controls')!)!;
      const targets = panel.querySelectorAll<HTMLElement>(
        '.settings-section > h2, .settings-details > summary, .settings-row, #passport-title, #passport-preview, #passport-existing, #passport-account-toggle',
      );
      for (const target of targets) {
        const hidden = target.closest('[hidden]');
        if (target.closest('dialog, .sr-only-row') || (hidden && hidden !== panel)) continue;
        const text = target.matches('.settings-row')
          ? target.querySelector('[data-i18n], #wear-parts .settings-row > span, .focus-row .settings-toggle > span')?.textContent
          : target.textContent;
        if (!text?.trim()) continue;
        // Toggle descriptions are searchable keywords, never part of the result title.
        if (!normalize(text).includes(term)) {
          const hint = target.matches('.settings-row.settings-toggle')
            ? target.querySelector('small[data-i18n]')?.textContent
            : null;
          if (!hint || !normalize(hint).includes(term)) continue;
        }
        const result = document.createElement('button');
        const category = document.createElement('small');
        category.textContent = tab.textContent?.trim() ?? '';
        result.append(text.trim(), category);
        result.onclick = () => {
          dialog.close();
          tab.click();
          for (let parent = target.closest('details'); parent; parent = parent.parentElement?.closest('details') ?? null)
            parent.open = true;
          const anchor = target.id === 'passport-title' ? document.getElementById('passport-account-toggle')! : target;
          const focus = anchor.querySelector<HTMLElement>(
            'input:not([hidden]):enabled, select:not([hidden]):enabled, wa-radio[aria-checked=true], button:not([hidden]):enabled',
          ) ?? anchor;
          if (focus === anchor && !anchor.matches('button,summary')) anchor.tabIndex = -1;
          focus.focus({ preventScroll: true });
          anchor.scrollIntoView({ block: 'center' });
        };
        results.append(result);
      }
    }
    empty.hidden = !!results.childElementCount;
  }
  function open() {
    if (document.querySelector('dialog[open]')) return;
    query.value = '';
    populate();
    dialog.showModal();
    query.focus();
  }
  document.getElementById('open-search')!.onclick = open;
  dialog.querySelector('button')!.onclick = () => dialog.close();
  query.oninput = populate;
  dialog.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && event.target === query) results.querySelector('button')?.click();
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [query, ...results.querySelectorAll('button')];
    const index = items.findIndex(item => item === document.activeElement);
    items[(index + items.length + (event.key === 'ArrowDown' ? 1 : -1)) % items.length].focus();
  };
  window.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      open();
    }
  });
}
