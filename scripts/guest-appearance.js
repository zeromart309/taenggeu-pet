// Open the local Vite settings page, then agent-browser eval --stdin < scripts/guest-appearance.js.
// No real session or server. Exercise the real settings UI with a synthetic desktop bridge.
(async () => {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const until = async (fn, label) => {
    for (let n = 0; n < 150; n++) {
      if (fn()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw Error(label);
  };
  const settings = (await import('/src/platform/bridge.ts')).defaultSettings();
  settings.cursorEnabled = true;
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;inset:0;width:950px;height:760px;z-index:9999;background:white';
  document.body.append(frame);
  const w = frame.contentWindow, doc = w.document;
  const byId = id => doc.getElementById(id);
  let member = false, attempts = 0;
  const totals = { seconds: 0, keyPresses: 0, mouseClicks: 0 };
  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'settings' } },
    transformCallback: () => 1,
    invoke: async name => {
      if (name === 'get_settings') return settings;
      if (name === 'get_permission_status') return { platform: 'macos', ready: true };
      if (name === 'plugin:app|version') return '0.9.0';
      if (name === 'get_sync_state') return { passport: null, pins: [], apiBase: 'https://example.invalid' };
      if (name === 'get_usage') return { daily: [], achievements: [], collection: {}, today: totals, lastSevenDays: totals, allTime: totals };
      if (name === 'reward_state') return [[], ['pingu-hood'], member];
      if (name === 'list_workshop_packs') return [];
      if (name === 'update_appearance' || name === 'apply_cursor_pack') attempts++;
      return null;
    },
  };
  doc.open();
  doc.write(await (await fetch('/settings.html')).text());
  doc.close();
  const baked = () => doc.querySelector('[data-skin="baked-egg-official"]');
  const option = (slot, id) => byId('wear-' + slot).querySelector('option[value="' + id + '"]');
  await until(() => baked() && option('headwear', 'pingu-hood'), 'settings failed to mount');
  const guest = () => {
    check(baked().disabled && !doc.querySelector('[data-skin="classic-fresh-taenggeu"]').disabled, 'guest skin');
    for (const slot of ['headwear','eyewear','mouse','keyboard']) {
      const allowed = [...byId('wear-' + slot).options].filter(o => !o.disabled);
      check(allowed.length === 1 && allowed[0].value === (slot === 'headwear' || slot === 'eyewear' ? '' : 'cream-65'), slot);
    }
  };
  guest();
  byId('wear-headwear').value = 'pingu-hood';
  byId('wear-headwear').dispatchEvent(new w.Event('change'));
  baked().click();
  check(attempts === 0, 'locked action dispatched');
  for (const signedIn of [true, false]) {
    member = signedIn;
    w.dispatchEvent(new w.Event('taenggeu:collection-changed'));
    await until(() => baked().disabled === !member, 'session transition');
    if (member) {
      check(!option('headwear', 'polka-dot-cap').disabled && !option('headwear', 'pingu-hood').disabled, 'member grants');
      check(option('eyewear', 'winter-glasses').disabled, 'unearned reward');
    } else guest();
  }
  byId('tab-appearance').click();
  check(byId('guest-wear-hint').getClientRects().length && byId('wear-parts').getClientRects().length, 'guest accessory panel');
  byId('tab-cursor').click();
  check(!byId('tab-cursor').getClientRects().length && byId('panel-cursor').hidden && !byId('cursorEnabled'), 'cursor hidden');
  check(byId('official-website').href === 'https://taenggeu.zeromart.cc.cd/' &&
    byId('release-website').href === 'https://taenggeu.zeromart.cc.cd/download.html', 'website');
  return 'guest → member → guest, accessories, cursor and website passed';
})();
