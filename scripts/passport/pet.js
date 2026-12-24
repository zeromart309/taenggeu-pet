import * as THREE from 'three';
import { member, option, opt, owner, watch } from './client';
let nod = 0,
  pat = 0,
  party = 0;
export function affection() {
  if (member()?.unlocks.includes(7)) pat = performance.now();
}
export function motion(quiet) {
  const time = performance.now();
  const wave = (start, duration) =>
    !quiet && start && time - start < duration ? Math.sin((Math.PI * (time - start)) / duration) : 0;
  return {
    nod: 0.23 * wave(nod, 760),
    sway:
      0.14 * wave(pat, 1400) * Math.sin((time - pat) / 225) +
      0.18 * wave(party, 2500) * Math.sin((time - party) / 103),
    heart: wave(pat, 1400) > 0 || wave(party, 2500) > 0,
  };
}
export function mountPet(scene, refreshMusic) {
  let identity = owner(),
    last = '',
    played = option('play')?.[1];
  function update() {
    const p = member();
    const day = p?.dates.at(-1);
    const latest = owner() + day;
    const preview = option('play');
    if (identity !== owner()) {
      identity = owner();
      nod = pat = party = 0;
      played = preview?.[1];
    }
    const action = preview && preview[1] !== played ? preview[0] : 0;
    played = preview?.[1];
    if (p?.unlocks.includes(3) && (last !== latest || action === 3)) nod = performance.now();
    if (action === 7) scene.triggerDirectPet('head');
    if (p?.unlocks.includes(30) && (action === 30 || option('celebrate'))) {
      opt('celebrate', false);
      party = performance.now();
      scene.celebrateAchievement(true, false, true);
    }
    last = latest;
    scene.clock.wake();
    refreshMusic();
  }
  window.addEventListener('passport-render', update);
  watch();
  update();
}
// An independent enamel rosette attached to the body. It never replaces a workshop slot.
export function attachPin(body) {
  const group = new THREE.Group();
  group.name = 'PassportPin';
  group.position.set(0.215, 0.43, 0.455);
  group.rotation.set(0.22, 0.4, -0.16);
  const rim = new THREE.MeshStandardMaterial({ color: 0xe29c32, metalness: 0.32, roughness: 0.36 });
  const pink = new THREE.MeshStandardMaterial({ color: 0xff8796 });
  const cream = new THREE.MeshStandardMaterial({ color: 0xfff1c6 });
  const bead = (x, y, z, size, mat) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(size, 20, 14), mat);
    m.position.set(x, y, z);
    m.scale.z = 0.43;
    group.add(m);
  };
  bead(0, 0, 0, 0.088, rim);
  for (let i = 0; i < 6; i++)
    bead(0.043 * Math.sin((i * Math.PI) / 3), 0.043 * Math.cos((i * Math.PI) / 3), 0.026, 0.034, pink);
  bead(0, 0, 0.042, 0.036, cream);
  bead(0, 0, 0.053, 0.023, rim);
  body.add(group);
  const sync = () => {
    group.visible = !!member() && option('pin');
  };
  sync();
  window.addEventListener('passport-render', sync);
  body.addEventListener('removed', () => window.removeEventListener('passport-render', sync));
  return () => window.removeEventListener('passport-render', sync);
}
