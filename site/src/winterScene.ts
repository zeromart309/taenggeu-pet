import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HatchShell } from '../../src/engine/scene/HatchShell';
import model from '../../assets/models/taenggeu-fresh.glb?url';

export async function mountGift(host: HTMLButtonElement, reduced: MediaQueryList) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  const { scene: root } = await new GLTFLoader().loadAsync(model);
  const body = root.getObjectByName('BodyMesh');
  if (!(body instanceof THREE.Mesh)) throw new Error('Missing BodyMesh');
  // For the classic finish keep only the calibrated egg and its yellow shell.
  const trim = root.getObjectByName('Slot_Shell')!;
  root.traverse(node => {
    if (node instanceof THREE.Mesh) node.visible = node === body || !!trim.getObjectById(node.id);
  });
  const shell = new HatchShell(body, trim);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1.35, 1.35, .84375, -.84375, .1, 30);
  camera.position.set(0, 2.55, 8);
  camera.lookAt(0, .55, 0);
  camera.updateMatrixWorld();
  const hemi = new THREE.HemisphereLight(0xffffff, 0xf3ede4, 2.1);
  const key = new THREE.DirectionalLight(0xfffaf2, 1.85);
  key.position.set(2.4, 4.4, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -.0006;
  const fill = new THREE.DirectionalLight(0xfffdf9, .95);
  fill.position.set(-2.6, 1.8, 3.8);
  const rim = new THREE.DirectionalLight(0xfff1d8, .55);
  rim.position.set(-2.4, 2.5, -2.4);
  const house = new THREE.PointLight(0xffaa45, 0, 1.2);
  house.position.set(-.75, .24, .32);
  const sparkle = new THREE.PointLight(0xffb452, 0, 2);
  sparkle.position.set(0, .49, .68);
  scene.add(root, sparkle, shell.group, shell.shadow, key, hemi, fill, rim, house);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.15;

  let target = 0;
  let angle = 0;
  let tapped = -Infinity;
  let frame = 0;
  let streak = 0;
  let surprise = -Infinity;
  let candyTap = -Infinity;
  let windowLight = false;
  let cane: THREE.Object3D | undefined;
  const festive = () => document.documentElement.dataset.season === 'christmas';
  function requestDraw() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function draw(now: number) {
    frame = 0;
    if (document.hidden || renderer.getContext().isContextLost()) return;
    const { theme } = document.documentElement.dataset;
    const night = theme === 'night';
    const christmas = festive();
    const candyTime = (now - candyTap) / 1000;
    const glowTime = (now - surprise) / 1000;
    const glow = glowTime < 1.8 ? Math.sin(Math.PI * glowTime / 1.8) ** 2 : 0;
    const elapsed = Math.min(2, Math.max(0, (now - tapped) / 1000));
    const playing = elapsed < .8;
    angle = reduced.matches ? 0 : THREE.MathUtils.lerp(angle, target, .16);
    root.visible = !christmas;
    root.rotation.y = angle;
    root.rotation.z = !christmas && playing && !reduced.matches ? .065 * Math.sin(elapsed * 12) * (1 - elapsed / .8) : 0;
    key.color.setHex(theme === 'dusk' ? 0xffca94 : theme === 'dawn' ? 0xffded1 : 0xfffaf2);
    hemi.color.setHex(night ? 0xa4caff : 0xffffff);
    hemi.intensity = night ? 1.05 : 2.1;
    key.intensity = night ? 1.15 : 1.85;
    fill.intensity = night ? .42 : .95;
    rim.color.setHex(night ? 0x89cdff : 0xfff1d8);
    rim.intensity = night ? 2.5 : .55;
    house.intensity = christmas ? (night ? .12 : 0) + (windowLight ? .45 : 0) + glow * .25 : 0;
    sparkle.position.x = reduced.matches || !glow ? 0 : Math.sin(glowTime * 5) * .48;
    sparkle.intensity = glow * .55 + (!christmas && playing ? .04 : 0);
    // 'knock' lights the bulbs in sequence. Never advance to crack or open.
    shell.update(playing ? 'knock' : night || glow ? 'reply' : 'whole', elapsed, reduced.matches, 0, camera, christmas);
    shell.group.visible = christmas;
    if (christmas && !cane) {
      // The peppermint stick is the only swept tube in the gingerbread village.
      scene.traverse(mesh => {
        if (mesh instanceof THREE.Mesh && mesh.geometry instanceof THREE.TubeGeometry) cane = mesh.parent!;
      });
    }
    if (cane) {
      const swing = candyTime < .9 && !reduced.matches ? .34 * Math.sin(14 * candyTime) * (1 - candyTime / .9) : 0;
      cane.rotation.z = -.19 + swing;
    }
    renderer.render(scene, camera);
    host.classList.add('live');
    if (playing || glowTime < 1.8 || candyTime < .9 || (!reduced.matches && Math.abs(target - angle) > .0005)) requestDraw();
  }
  function resize() {
    const width = Math.round(host.clientWidth * THREE.MathUtils.clamp(devicePixelRatio, 1.5, 2));
    renderer.setSize(width, Math.round(width * .625), false);
    requestDraw();
  }
  resize();
  host.append(renderer.domElement);
  new ResizeObserver(resize).observe(host);
  host.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || reduced.matches) return;
    const box = host.getBoundingClientRect();
    target = ((event.clientX - box.left) / box.width - .5) * .46;
    requestDraw();
  });
  host.addEventListener('pointerleave', () => { target = 0; requestDraw(); });
  host.addEventListener('click', event => {
    const x = event.detail ? event.offsetX / host.clientWidth : .5;
    const y = event.detail ? event.offsetY / host.clientHeight : .5;
    const now = performance.now();
    if (festive() && x < .30 && y > .42) windowLight = !windowLight;
    else if (festive() && x > .70 && y > .52) candyTap = now;
    else {
      streak = now - tapped < 600 ? streak + 1 : 1;
      if (streak === 3) {
        surprise = now;
        streak = 0;
      }
      tapped = now;
    }
    requestDraw();
  });
  document.addEventListener('visibilitychange', requestDraw);
  reduced.addEventListener('change', requestDraw);
  renderer.domElement.addEventListener('webglcontextlost', () => host.classList.remove('live'));
  renderer.domElement.addEventListener('webglcontextrestored', requestDraw);
  return requestDraw;
}
