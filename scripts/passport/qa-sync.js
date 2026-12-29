// Run in a fresh --qa --web settings page via agent-browser eval. Uses only disposable data.
(async () => {
  if (location.origin !== 'http://127.0.0.1:15126' || !document.querySelector('#mock-mail'))
    throw Error('QA only');
  const get = (id) => document.getElementById('passport-' + id);
  const wait = async (predicate) => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 40));
    }
    throw Error('Timed out: ' + String(predicate));
  };
  const input = (id, value) => {
    const field = get(id);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const click = async (id) => {
    if (get(id).disabled || get(id).closest('[hidden]')) throw Error('disabled ' + id);
    get(id).click();
    await wait(() => get('section').getAttribute('aria-busy') === 'false');
    await new Promise((r) => setTimeout(r, 50));
  };
  const count = () =>
    performance
      .getEntriesByType('resource')
      .filter((e) => new URL(e.name).pathname === '/api/sync' && e.responseStatus === 200).length;
  const synced = (n) => {
    if (count() !== n || !get('auto').checked || get('last').hidden) throw Error('sync failed at ' + n);
  };
  if (
    get('scope') ||
    get('privacy') ||
    document.querySelector('#passport-scope,#passport-privacy,#passport-telemetry-toggle,#real-mail')
  )
    throw Error('retired controls');
  if (/Brevo|Resend|真实发送|服务地址与隐私/.test(get('section').textContent))
    throw Error('technical copy leaked');
  const box = document.querySelector('#mock-mail');
  const read = async (n) => {
    box.open = true;
    await wait(() => box.querySelectorAll('article').length === n);
    return box.querySelector('article p').textContent.match(/\d{6}/)?.[0];
  };
  // Inspect disposable canvas text and intercept browser saves. Never write a code to disk.
  const saves = [];
  const text = [];
  const draw = CanvasRenderingContext2D.prototype.fillText;
  const download = HTMLAnchorElement.prototype.click;
  CanvasRenderingContext2D.prototype.fillText = function (...args) {
    if (this.canvas.width === 1272 && this.canvas.height === 800) text.push(args[0]);
    return draw.apply(this, args);
  };
  HTMLAnchorElement.prototype.click = function () {
    if (!this.href.startsWith('blob:')) throw Error('Unexpected card URL');
    saves.push(this.download);
  };
  async function save(id, code) {
    const before = saves.length;
    text.length = 0;
    await click(id);
    const name = code ? 'taenggeu-private.png' : 'taenggeu-display.png';
    if (saves.length !== before + 1 || saves.at(-1) !== name || !text.includes('安安')) throw Error('card save');
    if (code ? !text.includes(code) : text.some(line => /TAENG-|@/.test(line))) throw Error('wrong card fields');
  }
  try {
    if (get('create').disabled) throw Error('default pet name');
    input('nickname', '安安');
    if (get('create').disabled) throw Error('optional email');
    get('extra').open = true;
    input('email', 'test@163.cin');
    if (!get('create').disabled || get('status').hidden) throw Error('typo');
    input('email', 'simulator@example.invalid');
    await click('create');
    await read(1);
    await wait(() => box.querySelector('img')?.naturalWidth === 1272);
    await click('reveal');
    const first = get('fresh-code').textContent;
    if (!first.startsWith('TAENG-') || box.textContent.includes(first)) throw Error('private');
    if (saves.length || text.length) throw Error('automatic export');
    await save('display-fresh');
    await save('save-card', first);
    synced(1);
    box.open = false;
    await click('hide');
    await click('account-toggle');
    await save('display');
    get('security').open = true;
    input('verify', first);
    await save('save-current', first);
    if (get('verify').value) throw Error('code retained');
    get('correct').open = true;
    input('correct-email', 'correct@example.invalid');
    if (!get('correct-send').disabled) throw Error('private code required');
    input('verify', first);
    await click('correct-send');
    input('correct-code', await read(2));
    box.open = false;
    await click('correct-submit');
    if (get('resend').hidden) throw Error('missing resend');
    await click('resend');
    await read(3);
    box.open = false;
    if (!get('resend').hidden) throw Error('resend still enabled');
    await click('reveal');
    const second = get('fresh-code').textContent;
    await save('save-card', second);
    synced(2);
    if (first === second) throw Error('rotation');
    await click('hide');
    await click('account-toggle');
    await click('logout');
    await click('account-toggle');
    await click('to-recover');
    input('recover-email', 'correct@example.invalid');
    await click('recover-send');
    input('recover-code', await read(4));
    box.open = false;
    await click('recover-submit');
    await click('reveal');
    const next = get('fresh-code').textContent;
    if (next === second || next === first || !next.startsWith('TAENG-')) throw Error('recovery');

    await click('reveal');
    await save('save-card', next);
    synced(3);
    await click('hide');
    const logout = async () => {
      await click('account-toggle');
      await click('logout');
    };
    const login = async () => {
      await click('existing');
      input('redeem-code', next);
      await click('login');
    };
    await logout();
    await login();
    synced(4);
    await click('account-toggle');
    get('security').open = true;
    input('verify', second);
    await click('save-current');
    if (saves.length !== 6) throw Error('revoked code exported');
    await click('auto');
    await click('logout');
    await login();
    if (count() !== 4 || get('auto').checked) throw Error('opt-out lost');
    await click('account-toggle');
    return { successfulSyncs: count(), closedPreference: !get('auto').checked, cardSaves: saves.length };
  } finally {
    CanvasRenderingContext2D.prototype.fillText = draw;
    HTMLAnchorElement.prototype.click = download;
  }
})();
