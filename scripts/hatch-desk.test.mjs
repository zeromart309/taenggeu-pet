import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { HatchDesk } from '../src/engine/scene/hatchDesk.ts';

test('hatching preserves framing, shared materials and hidden parts through reveal', () => {
  const desk = new HatchDesk();
  const key = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ opacity: .8 }));
  key.castShadow = true;
  const hidden = key.clone();
  hidden.visible = false;
  hidden.position.x = 3;
  desk.add(key, key.clone(), hidden);
  const bounds = new THREE.Box3().setFromObject(desk);
  desk.renderFrame(true, 0, () => {
    assert.equal(desk.visible, false);
    assert.deepEqual(new THREE.Box3().setFromObject(desk), bounds);
  });
  desk.reveal(100, false);
  desk.renderFrame(false, 325, () => {
    assert.equal(key.material.opacity, .4);
    assert.equal(key.material.transparent, true);
    assert.equal(key.castShadow, false);
  });
  desk.renderFrame(false, 600, () => {
    assert.equal(desk.visible, true);
    assert.equal(key.material.opacity, .8);
    assert.equal(key.material.transparent, false);
    assert.equal(key.castShadow, true);
    assert.equal(hidden.visible, false);
  });
});

test('replay cancels a fade, skip and reduced motion restore immediately', () => {
  const desk = new HatchDesk();
  desk.reveal(100, false);
  desk.renderFrame(true, 105, () => assert.equal(desk.visible, false));
  desk.renderFrame(false, 105, () => assert.equal(desk.visible, true));
  desk.renderFrame(true, 200, () => assert.equal(desk.visible, false));
  desk.reveal(201, true);
  desk.renderFrame(false, 201, () => assert.equal(desk.visible, true));
});
