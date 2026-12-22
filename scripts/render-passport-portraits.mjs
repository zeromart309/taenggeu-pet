import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
// Run from the repository root with Vite serving the desktop app locally.
// node scripts/render-passport-portraits.mjs 1420
const port = Number(process.argv[2] ?? 1420);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid Vite port');
const session = 'passport-render-' + process.pid;
function evaluate(fn) {
  const raw = execFileSync('agent-browser', ['--session', session, 'eval', fn, '--json'], {
    maxBuffer: 8000000,
  });
  return JSON.parse(raw).data.result;
}
async function render() {
  const { createStage } = await import('/src/engine/createStage.ts');
  const { defaultSettings } = await import('/src/platform/bridge.ts');
  const { BUILTIN_PRESETS } = await import('/src/workshop/catalog.ts');
  const host = document.body.appendChild(document.createElement('div'));
  host.style = 'position:fixed;left:-1500px;top:0;width:1024px;height:1024px';
  const stage = await createStage(host, { orbit: true });
  const { renderer, camera, scene } = stage;
  const images = {};
  try {
    for (const preset of BUILTIN_PRESETS) {
      await stage.applySettings({
        ...defaultSettings(),
        slots: preset.slots,
        tints: preset.tints ?? {},
        activePreset: preset.presetId,
        posture: 'standing',
      });
      // Freeze the actual desktop stage before any blink, tilt or desk animation.
      stage.clock.stop();
      stage.desk.visible = stage.shadowFloor.visible = false;
      stage.expressions.forEach((obj, i) => {
        if (obj) obj.visible = i === 0;
      });
      stage.standFeet.forEach((obj) => (obj.visible = true));
      stage.sitFeet.forEach((obj) => (obj.visible = false));
      stage.eyePivots.forEach(({ pivot }) => (pivot.scale.y = 1));
      stage.bodyGroup.rotation.set(0, 0, 0);
      stage.bodyGroup.position.y = 0;
      const [key, fill, rim] = scene.children.filter((l) => l.isDirectionalLight);
      scene.children.find((l) => l.isHemisphereLight).intensity = 1.25;
      key.position.set(-3, 4, 3);
      key.intensity = 2.1;
      fill.position.set(3, 0, 2);
      fill.intensity = 0.56;
      rim.position.set(2, 2, -3);
      rim.intensity = 2.5;
      renderer.toneMappingExposure = 1.04;
      renderer.setPixelRatio(1);
      renderer.setSize(1024, 1024, false);
      camera.position.set(0.19, 0.53, 2.05);
      camera.lookAt(0, 0.39, -0.18);
      camera.aspect = 1;
      camera.fov = 30;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      const src = document.createElement('canvas');
      src.width = src.height = 1024;
      const c = src.getContext('2d');
      c.drawImage(renderer.domElement, 0, 0);
      const pixels = c.getImageData(0, 0, 1024, 1024).data;
      let l = 1024,
        t = 1024,
        r = 0,
        b = 0;
      for (let i = 3; i < pixels.length; i += 4)
        if (pixels[i] > 16) {
          const x = (i >> 2) % 1024,
            y = i >> 12;
          l = Math.min(l, x);
          t = Math.min(t, y);
          r = Math.max(r, x);
          b = Math.max(b, y);
        }
      if (l < 1 || t < 1 || r >= 1023 || b >= 1023 || r <= l)
        throw Error(preset.presetId + ' ' + [l, t, r, b]);
      const cx = (l + r) / 2,
        cy = (t + b) / 2;
      // Fit the farthest opaque pixel, including hats and feet, inside a circular crop.
      let radius = 0;
      for (let i = 3; i < pixels.length; i += 4)
        if (pixels[i] > 16)
          radius = Math.max(radius, Math.hypot(((i >> 2) % 1024) - cx, (i >> 12) - cy));
      const out = document.createElement('canvas');
      out.width = out.height = 384;
      const ctx = out.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      const scale = 174 / radius;
      ctx.drawImage(src, 192 - cx * scale, 192 - cy * scale, 1024 * scale, 1024 * scale);
      images[preset.presetId] = out.toDataURL('image/webp', 0.98);
    }
  } finally {
    stage.dispose();
    host.remove();
  }
  return images;
}
let images;
try {
  execFileSync('agent-browser', [
    '--session',
    session,
    'open',
    'http://127.0.0.1:' + port + '/settings.html#passport',
  ]);
  images = evaluate('(' + render.toString() + ')()');
} finally {
  execFileSync('agent-browser', ['--session', session, 'close']);
}
const path = 'src/sync/portraits';
mkdirSync(path, { recursive: true });
for (const [id, data] of Object.entries(images)) {
  if (!/^[a-z0-9-]+$/.test(id) || !data.startsWith('data:image/webp;base64,'))
    throw Error('Invalid portrait');
  const buf = Buffer.from(data.split(',')[1], 'base64');
  writeFileSync(path + '/' + id + '.webp', buf);
  console.log(id, buf.length);
}
