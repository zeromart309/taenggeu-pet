import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTrack } from '../src/state/music.ts';

test('only accepts structured playing events and drops unrelated data', () => {
  const track = { playing: true, artist: '태연', title: 'INVU', app: 'Spotify', isTaeyeon: true };
  assert.deepEqual(parseTrack({ ...track, artwork: 'unused' }), track);
  for (const value of [false, null, {}, { ...track, playing: false }, { ...track, title: 1 },
    { ...track, app: 'x'.repeat(321) }, { ...track, isTaeyeon: 'false' }]) {
    assert.equal(parseTrack(value), null);
  }
});

import { PetStateMachine } from '../src/state/petStateMachine.ts';

test('listening postpones natural sleep and respects forced quiet states', () => {
  const pet = new PetStateMachine();
  assert.equal(pet.step(60, true).state, 'idle');
  assert.equal(pet.step(0, false).state, 'sleep');
  pet.setPowerSave(true);
  assert.equal(pet.step(0, true).state, 'sleep');
  pet.setPrivacy(true);
  assert.equal(pet.step(0, true).state, 'privacy');
});

test('localized artist names preserve the native starlight decision', () => {
  for (const artist of ['太妍', '金太妍', '김태연']) {
    const track = { playing: true, artist, title: 'INVU', app: 'Music', isTaeyeon: true };
    assert.deepEqual(parseTrack(track), track);
    assert.equal(parseTrack({ ...track, isTaeyeon: false }).isTaeyeon, false);
  }
});

import { readFileSync } from 'node:fs';
import { headphonePart } from '../src/workshop/headphonePalette.ts';

test('official outfits have distinct headphone palettes independent of headwear', () => {
  const pack = new URL('../skins/presets/official-starter/', import.meta.url);
  const read = path => JSON.parse(readFileSync(new URL(path, pack), 'utf8'));
  const palettes = new Set();
  for (const path of read('manifest.json').presets) {
    const { slots } = read(path);
    const outfit = Object.freeze({ ...slots, bodyFinish: slots.body_finish });
    const part = headphonePart(outfit);
    assert.equal(part.slot, 'headphones');
    assert.deepEqual(part.tintChannels.map(c => c.id), ['shell', 'cushion', 'accent']);
    palettes.add(part.tintChannels.map(c => c.defaultHex).join(','));
  }
  assert.equal(palettes.size, 8);
});
