// Run in Chromium on a fresh Vite preview:
// agent-browser eval --stdin < scripts/windows-tour-drag.js
// The iframe uses the real stage, pointer handlers and tour with mocked Windows IPC.
(async () => {
  const check = (value, message) => { if (!value) throw Error(message); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (condition, message) => {
    for (let i = 0; i < 150; i++) {
      if (condition()) return;
      await wait(60);
    }
    throw Error(message);
  };
  const settings = (await import('/src/platform/bridge.ts')).defaultSettings();
  const frame = document.createElement('iframe');
  frame.style.cssText = 'background:white;position:fixed;inset:0;width:460px;height:450px;border:none;z-index:99999';
  document.body.append(frame);
  const w = frame.contentWindow;
  let resolveDrag, resolveSave;
  const drags = [], saves = [];
  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' } },
    transformCallback: () => 1,
    invoke: async (name, args) => {
      if (name === 'plugin:window|outer_position') return { x: 10, y: 20 };
      if (name === 'get_settings') return settings;
      if (name === 'get_permission_status') return { platform: 'windows', ready: true };
      if (name === 'plugin:app|version') return '0.6.0';
      if (name === 'reward_state') return [[], []];
      if (name === 'start_pet_drag') {
        drags.push(args.drag);
        return new Promise(resolve => { resolveDrag = resolve; });
      }
      if (name === 'save_window_position') {
        saves.push(args);
        if (args.x < 0) return new Promise(resolve => { resolveSave = resolve; });
      }
      return null;
    },
  };
  const doc = w.document;
  doc.open();
  doc.write(await (await fetch('/')).text());
  doc.close();
  const step = () => doc.querySelector('.welcome')?.dataset.step;
  const busy = () => doc.querySelector('.welcome').classList.contains('busy');
  await until(() => step() === 'welcomeTap', 'first run');
  await until(() => doc.querySelector('.parcel').style.width, 'first render');
  const canvas = doc.querySelector('#pet-stage-host canvas');
  const send = (name, dx = 0, screen = dx, buttons = 1) =>
    canvas.dispatchEvent(new w.PointerEvent(name, { bubbles: true, pointerId: 1, button: 0,
      buttons, clientX: 280 + dx, clientY: 226, screenX: 600 + screen, screenY: 300 }));
  const drag = () => { send('pointerdown'); send('pointermove', 8); };
  const hatch = async () => {
    for (let i = 0; i < 3; i++) {
      doc.querySelector('.parcel').click();
      await until(() => !busy(), 'hatch');
    }
    await until(() => step() === 'welcomeDrag', 'drag lesson');
  };
  drag();
  await until(() => drags.length === 1, 'shell drag');
  resolveDrag({ x: 10, y: 20 });
  await until(() => saves.length === 1, 'shell position');
  check(!busy() && step() === 'welcomeTap', 'shell moved without knocking');
  await hatch();
  for (const [dx, screen, buttons] of [[0, 0, 1], [4, 4, 1], [12, 0, 1], [9, 9, 0]]) {
    send('pointerdown');
    send('pointermove', dx, screen, buttons);
    send('pointerup', dx, screen, 0);
  }
  send('pointerdown');
  send('pointercancel');
  send('pointermove', 15);
  send('pointerdown');
  doc.querySelector('#pet-stage-host').dispatchEvent(new w.PointerEvent('lostpointercapture', { pointerId: 1 }));
  send('pointermove', 15);
  check(drags.length === 1 && !busy(), 'click, jitter, layout, release or cancellation');
  drag();
  resolveDrag(null);
  await wait(100);
  check(!busy() && saves.length === 1, 'no native movement');
  for (let pass = 0; pass < 2; pass++) {
    if (pass) {
      send('pointerdown');
      send('pointerup', 8, 8, 0);
    } else drag();
    send('lostpointercapture');
    send('pointercancel');
    check(drags.length === 3 + pass && drags.at(-1).dx === 8, 'one native drag');
    resolveDrag({ x: -800, y: 240 });
    await until(() => busy(), 'success without pointerup');
    check(saves.length === pass + 2 && saves.at(-1).x === -800, 'save once');
    resolveSave();
    await until(() => step() === 'welcomePet', 'pet lesson');
    if (!pass) {
      w.dispatchEvent(new w.StorageEvent('storage', { key: 'taenggeu.replayWelcome', newValue: '1' }));
      await hatch();
    }
  }
  return { step: step(), drags, saves };
})()
