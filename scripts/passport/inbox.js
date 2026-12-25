// Mounted by the local Vite server only. Never interpret messages as markup.
const box = document.querySelector('#mock-mail');
const list = box.querySelector('div');
async function load() {
  const messages = await (await fetch('/api/mock-inbox', { method: 'POST' })).json();
  if (!box.open) return;
  list.textContent = messages.length ? '' : '暂时没有邮件';
  for (const { address, subject, text, png } of messages) {
    const item = document.createElement('article');
    const title = document.createElement('b');
    title.textContent = address + ' · ' + subject;
    const content = document.createElement('p');
    content.style.whiteSpace = 'pre-line';
    content.textContent = text;
    item.append(title, content);
    if (png) {
      const image = document.createElement('img');
      image.src = 'data:image/png;base64,' + png;
      image.alt = '展示卡预览';
      image.style.width = '100%';
      const link = document.createElement('a');
      link.download = 'taenggeu-passport-card.png';
      link.href = image.src;
      link.append(image);
      item.append(link);
    }
    list.append(item, document.createElement('hr'));
  }
}
box.ontoggle = () => (box.open ? load() : list.replaceChildren());
box.querySelector('button').onclick = load;
document.querySelector('#passport-dialog').addEventListener('close', () => {
  box.open = false;
});
if (!location.hash) location.hash = 'passport';
// Refresh an already expanded inbox once a send finishes.
new MutationObserver((records) => {
  if (
    records.some((r) => r.oldValue === 'true') &&
    box.open &&
    document.querySelector('#passport-section').getAttribute('aria-busy') === 'false'
  )
    void load();
}).observe(document.querySelector('#passport-section'), {
  attributes: true,
  attributeFilter: ['aria-busy'],
  attributeOldValue: true,
});
