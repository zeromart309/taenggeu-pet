// Keep the select as the single binding for saves, restores and older WebViews.
export function enhanceSegments(select: HTMLSelectElement): () => void {
  let group: HTMLElementTagNameMap['wa-radio-group'] | undefined;
  const sync = () => {
    if (group && group.value !== select.value) group.value = select.value;
  };
  if (!CSS.supports('selector(:state(checked))') || !HTMLElement.prototype.attachInternals) return sync;

  void import('@awesome.me/webawesome/dist/components/radio-group/radio-group.js').then(async () => {
    const label = select.labels?.[0];
    if (!label || document.activeElement === select) return;
    const segments = document.createElement('wa-radio-group');
    segments.className = 'settings-segments';
    segments.orientation = 'horizontal';
    segments.size = 's';
    const title = document.createElement('span');
    title.slot = 'label';
    title.dataset.i18n = label.dataset.i18n;
    title.textContent = label.textContent;
    segments.append(title);
    for (const option of select.options) {
      const radio = document.createElement('wa-radio');
      radio.appearance = 'button';
      radio.value = option.value;
      if (option.dataset.i18n) radio.dataset.i18n = option.dataset.i18n;
      radio.textContent = option.text;
      segments.append(radio);
    }
    segments.value = select.value;
    segments.hidden = true;
    select.after(segments);
    await segments.updateComplete;
    if (document.activeElement === select || !segments.shadowRoot) {
      segments.remove();
      return;
    }
    group = segments;
    sync();
    segments.addEventListener('change', () => {
      if (typeof segments.value !== 'string' || segments.value === select.value) return;
      select.value = segments.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    label.hidden = select.hidden = true;
    segments.hidden = false;
  }).catch(error => console.warn('Using native setting selector', error));
  return sync;
}
