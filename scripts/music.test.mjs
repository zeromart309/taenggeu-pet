import assert from 'node:assert/strict';
import test from 'node:test';
import { keepPausedSticker, parseTrack, trackSubtitle } from '../src/state/music.ts';

test('only accepts structured playing events and drops unrelated data', () => {
  const track = { playing: true, artist: '태연', title: 'INVU', album: 'INVU', isTaeyeon: true };
  assert.deepEqual(parseTrack({ ...track, app: 'Spotify', artwork: 'unused' }), track);
  for (const value of [false, null, {}, { ...track, playing: false }, { ...track, title: 1 },
    { ...track, album: 'x'.repeat(321) }, { ...track, isTaeyeon: 'false' }]) {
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
    const track = { playing: true, artist, title: 'INVU', album: '', isTaeyeon: true };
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

test('live beats drive one accent each and fade back to the default tempo', () => {
  const pet = new PetStateMachine();
  pet.setMusic('normal');
  for (let i = 0; i < 24; i++) {
    pet.setAudioBeat({ bpm: 120, energy: 1, beat: i % 10 === 0 });
    const frame = pet.step(.05, true);
    assert.equal(frame.musicPulse, i % 10 === 0);
    assert.ok(frame.musicEnergy > 0 && frame.musicEnergy <= 1);
    assert.ok(frame.musicNod >= 0 && frame.musicNod < .15);
    assert.equal(pet.step(0, true).musicPulse, false);
  }
  assert.equal(pet.step(0, true).musicBpm, 120);
  const fallback = pet.step(2, true);
  assert.equal(fallback.musicBpm, 100);
  assert.equal(fallback.musicPulse, null);
  assert.ok(fallback.musicEnergy < .001);
});

test('invalid events, privacy, sleep and stop cannot leave a pending beat', () => {
  const pet = new PetStateMachine();
  pet.setMusic('normal');
  pet.setAudioBeat({ bpm: NaN, energy: Infinity, beat: true });
  assert.equal(pet.step(.01).musicPulse, null);
  for (const guard of ['setPrivacy', 'setPowerSave']) {
    pet.setAudioBeat({ bpm: 165, energy: .8, beat: true });
    pet[guard](true);
    const quiet = pet.step(.02, true);
    assert.equal(quiet.musicBeat, null);
    assert.equal(quiet.musicNod, 0);
    pet[guard](false);
    assert.equal(pet.step(.02, true).musicPulse, null);
  }
  pet.setAudioBeat({ bpm: 165, energy: .8, beat: true });
  pet.setMusic('off');
  pet.setMusic('normal');
  assert.equal(pet.step(.02, true).musicBpm, 100);
});

test('paused sticker expires after five seconds unless still hovered', () => {
  assert.equal(keepPausedSticker(100, 5099, false), true);
  assert.equal(keepPausedSticker(100, 5100, false), false);
  assert.equal(keepPausedSticker(100, 9000, true), true);
  assert.equal(keepPausedSticker(100, 9001, false), false);
});

test('sticker shows artist and album without empty separators or repeated fallback title', () => {
  const track = { playing: true, title: 'Weekend', artist: '태연', album: 'INVU', isTaeyeon: true };
  assert.equal(trackSubtitle(track), '태연 · INVU');
  assert.equal(trackSubtitle({ ...track, title: '' }), 'INVU');
  assert.equal(trackSubtitle({ ...track, artist: '' }), 'INVU');
  assert.equal(trackSubtitle({ ...track, album: '  ' }), '태연');
  assert.equal(trackSubtitle({ ...track, artist: '', album: '' }), '');
  assert.equal(trackSubtitle(parseTrack({ ...track, album: undefined, app: 'Spotify' })), '태연');
});

test('default notes land on nod peaks across tempo changes and phase wrap', () => {
  const pet = new PetStateMachine();
  pet.setMusic('normal', 120);
  assert.equal(pet.step(0, true).musicNote, true);
  for (let beat = 1; beat <= 10; beat++) {
    const bpm = beat <= 4 ? 120 : 60;
    pet.setMusic('normal', bpm);
    assert.equal(pet.step(30 / bpm, true).musicNote, false);
    const peak = pet.step(30 / bpm, true);
    assert.equal(peak.musicBeat, beat % 8);
    assert.equal(peak.musicNote, true);
    assert.ok(peak.musicNod > .08);
    assert.equal(pet.step(0, true).musicNote, false);
  }
});

test('only real onsets emit live notes, including after long passages without drums', () => {
  const pet = new PetStateMachine();
  pet.setMusic('taeyeon');
  function send(dt, beat) {
    pet.setAudioBeat({ bpm: 120, energy: .8, beat });
    return pet.step(dt, true);
  }
  for (let i = 0; i < 40; i++) assert.equal(send(.05, false).musicNote, false);
  assert.equal(send(.01, true).musicNote, true);
  assert.equal(send(.25, true).musicNote, false);
  assert.equal(send(.01, true).musicNote, true);
  assert.equal(send(.01, false).musicNote, false);
  const fallback = Array.from({ length: 160 }, () => pet.step(.01, true));
  assert.ok(fallback.some(frame => frame.musicPulse === null && frame.musicNote));
});

import { MusicCadence } from '../src/engine/scene/MusicCadence.ts';

test('high refresh music frames use whole display ticks under the selected cap', () => {
  for (const [hz, cap, stride] of [[80, 60, 2], [90, 60, 2], [120, 60, 2], [120, 30, 4], [80, 120, 1]]) {
    const cadence = new MusicCadence();
    for (let i = 0; i < 120; i++) {
      const due = cadence.frame(Math.round(i * 1000 / hz), cap, true);
      if (i >= 24) assert.equal(due, (i - 24) % stride === 0);
    }
    assert.equal(cadence.frame(2000, cap, false), null);
  }
});

test('a slower display or resume releases the high refresh limiter immediately', () => {
  const cadence = new MusicCadence();
  for (let i = 0; i <= 24; i++) cadence.frame(i * 12.5, 60, true);
  assert.equal(cadence.frame(325, 60, true), null);
});

test('stalls expire old input without skipping a whole nod', () => {
  const pet = new PetStateMachine();
  pet.setMusic('normal');
  pet.setAudioBeat({ bpm: 120, energy: .8, beat: true });
  pet.step(.02, true);
  const frame = pet.step(1, true, .05);
  assert.equal(frame.musicPulse, null);
  assert.ok(frame.musicBeat < .15);
  assert.equal(frame.musicNote, false);
});
