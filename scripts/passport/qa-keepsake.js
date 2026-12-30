// Run in the isolated --web --qa settings page. Never use a live account.
(async () => {
  if (location.origin !== 'http://127.0.0.1:15126' || !document.querySelector('#mock-mail')) throw Error('QA only');
  const get = id => document.getElementById('passport-' + id);
  const check = (ok, label) => { if (!ok) throw Error(label); };
  const wait = async cb => {
    for (let i = 0; i < 100; i++) {
      if (cb()) return;
      await new Promise(resolve => setTimeout(resolve, 45));
    }
    throw Error(String(cb));
  };
  const click = async id => {
    check(!get(id).disabled && !get(id).closest('[hidden]'), id);
    get(id).click();
    await wait(() => get('section').ariaBusy === 'false');
    await new Promise(resolve => setTimeout(resolve, 55));
  };
  const fill = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (get('dialog').open) await click('close');
  check(get('preview').classList.contains('is-locked'), 'guest passport locked');
  await click('preview');
  check(get('dialog').open && !get('keepsake').open && !get('canvas').childElementCount, 'no sample passport');
  check(!get('existing-field').hidden && get('guide').textContent, 'sign-in guide');
  fill('redeem-code', 'visitor@example.invalid');
  await click('login');
  check(get('redeem-code').getAttribute('aria-invalid') === 'true' && !get('status').hidden, 'reject email login');
  const originalFetch = window.fetch;
  try {
    window.fetch = async () => { throw Error('Simulated network failure'); };
    fill('redeem-code', 'TAENG-TEST-TEST-TEST');
    await click('login');
    const toast = get('dialog').querySelector('.settings-toast[data-tone="error"]');
    check(toast?.querySelector('[role="alert"]')?.textContent && get('status').hidden, 'modal alert');
    check(!toast.textContent.includes('TAENG-'), 'no credentials in toast');
    toast.querySelector('button').click();
    check(!toast.isConnected, 'dismiss alert');
  } finally {
    window.fetch = originalFetch;
  }
  await click('to-recover');
  check(!get('recover').hidden && get('guide').textContent, 'recovery guide');
  await click('to-create');
  await click('create');
  check(!get('fresh-code-box').hidden && get('status').hidden, 'no email should be needed');
  const serial = get('id').textContent.slice(4);
  check(/^[A-F0-9]{24}$/.test(serial), 'full identifier');
  await click('reveal');
  const secret = get('fresh-code').textContent;
  await click('hide');
  await click('preview');
  const card = get('canvas').querySelector('canvas');
  check(card && card.width === 1272 && card.height === 800, 'preview');
  const alt = card.getAttribute('aria-label');
  check(alt.includes(serial) && !alt.includes(secret), 'public only');
  await click('dismiss');
  await wait(() => !get('keepsake').open);
  await click('account-toggle');
  await click('recovery-state');
  check(get('correct').open, 'bind');
  fill('verify', secret);
  const address = 'qa-' + Date.now() + '@example.invalid';
  fill('correct-email', address);
  await click('correct-send');
  const mail = (await (await fetch('/api/mock-inbox', { method: 'POST' })).json()).find(m => m.address === address);
  check(!!mail, 'mock mail');
  check(get('dialog').querySelector('.settings-toast[data-tone="success"] [role="status"]'), 'mail feedback');
  fill('correct-code', mail.text.match(/\d{6}/)[0]);
  await click('correct-submit');
  await click('reveal');
  check(!get('fresh-code-box').hidden && get('fresh-code').textContent !== secret, 'reissue');
  await click('hide');
  await click('account-toggle');
  await wait(() => !get('recovery-state').hidden);
  check(get('id').textContent.endsWith(serial) && get('confirmEmail').hidden, 'unchanged id after verification');
  return { toast: true, guestGuide: true, withoutEmail: true, card: true, verified: true, stableId: true };
})();
