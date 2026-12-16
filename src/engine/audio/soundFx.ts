import type { AppSettings, SoundProfileId } from '../../state/types';

const SOUND_KEY = 'taenggeu-sound-enabled';
const PROFILE_KEY = 'taenggeu-sound-profile';

function parseProfile(value: string | null): SoundProfileId {
  return value === 'thock' || value === 'walnut' ? value : 'cream';
}

// Bake a switch strike, plate resonance and softer return into one mono sample.
function thock(context: AudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * .14), context.sampleRate);
  const pcm = buffer.getChannelData(0);
  for (const [delay, gain, pitch] of [[0, .32, 1.8], [.004, 1, 1], [.073, .34, 1.45]]) {
    const start = Math.round(delay * context.sampleRate);
    for (let i = start; i < pcm.length; i++) {
      const t = (i - start) / context.sampleRate;
      const phase = 2 * Math.PI * t * pitch;
      pcm[i] += gain * (
        .061 * Math.sin(phase * 242) * Math.exp(-80 * t)
        + .046 * Math.sin(phase * 617) * Math.exp(-125 * t)
        + .038 * Math.sin(phase * 1213) * Math.exp(-240 * t)
        + .07 * (Math.random() * 2 - 1) * Math.exp(-610 * t)
      );
    }
  }
  return buffer;
}

export class SoundFx {
  private sample?: AudioBuffer;
  private keyboardVolume = 1;
  private interactionVolume = .65;
  private output!: GainNode;

  configure(settings: AppSettings): void {
    this.keyboardVolume = settings.keyboardVolume;
    this.interactionVolume = settings.interactionVolume;
    this.profile = settings.soundProfile;
  }

  private context?: AudioContext;
  private noise?: AudioBuffer;
  private lastKey = -Infinity;
  private lastChime = -Infinity;
  private enabled: boolean;
  private profile: SoundProfileId =
    parseProfile(localStorage.getItem(PROFILE_KEY));
  private readonly controls = [...document.querySelectorAll<HTMLButtonElement>('[data-sound-toggle]')];

  constructor(private readonly usePreferences = false) {
    this.enabled = !usePreferences && localStorage.getItem(SOUND_KEY) === 'true';
    for (const button of this.controls) button.addEventListener('click', this.toggle);
    window.addEventListener('pointerdown', this.unlock, true);
    window.addEventListener('keydown', this.unlock);
    window.addEventListener('storage', this.sync);
    this.renderControls();
  }

  public renderControls(): void {
    const text = this.enabled ? '音效：开' : '音效：关';
    for (const button of this.controls) {
      button.setAttribute('aria-pressed', String(this.enabled));
      const label = button.querySelector('[data-sound-label]');
      if (label) label.textContent = text;
      else button.textContent = text;
    }
    for (const select of document.querySelectorAll<HTMLSelectElement>('select[data-sound-profile]')) {
      select.value = this.profile;
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) this.unlock();
    this.renderControls();
  }

  private readonly sync = (event: StorageEvent) => {
    if (event.key === SOUND_KEY && !this.usePreferences) {
      this.enabled = event.newValue === 'true';
      this.renderControls();
    } else if (event.key === PROFILE_KEY && !this.usePreferences) {
      this.profile = parseProfile(event.newValue);
      this.renderControls();
    }
  };

  private readonly toggle = () => {
    this.enabled = !this.enabled;
    localStorage.setItem(SOUND_KEY, String(this.enabled));
    this.renderControls();
    this.unlock();
  };

  private readonly unlock = () => {
    if (!this.enabled || !window.AudioContext) return;
    const context = this.context ??= new AudioContext();
    this.sample ??= thock(context);
    if (context.state === 'suspended') void context.resume().catch(() => undefined);
  };

  private tone(
    context: AudioContext,
    time: number,
    hz: number,
    endHz: number,
    gain: number,
    length: number,
    type: OscillatorType = 'sine',
  ): void {
    const wave = context.createOscillator();
    const envelope = context.createGain();
    wave.type = type;
    wave.frequency.setValueAtTime(hz, time);
    wave.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), time + length);
    envelope.gain.setValueAtTime(gain, time);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    wave.connect(envelope).connect(this.output);
    wave.start(time);
    wave.stop(time + length);
  }

  getProfile(): SoundProfileId {
    return this.profile;
  }

  setProfile(profile: SoundProfileId): void {
    this.profile = parseProfile(profile);
    try {
      localStorage.setItem(PROFILE_KEY, this.profile);
    } catch {
      // ignore storage errors
    }
    this.renderControls();
  }

  play(kind: 'shell' | 'celebrate' | 'tickle' | 'cheek' | 'bubble' | 'sparkle' | 'key' | 'mouse' | 'pet' | 'grumpy' | 'surprised', side: -1 | 1 = 1): void {
    const context = this.context;
    if (!this.enabled || context?.state !== 'running') return;
    const volume = kind === 'key' ? this.keyboardVolume : this.interactionVolume;
    if (!volume) return;
    const now = context.currentTime;
    if (kind === 'key' || kind === 'mouse') {
      if (now - this.lastKey < .035) return;
      this.lastKey = now;
    } else {
      if (kind !== 'shell' && kind !== 'celebrate' && now - this.lastChime < (kind === 'sparkle' ? .55 : .16)) return;
      this.lastChime = now;
    }
    this.output = context.createGain();
    this.output.gain.value = volume;
    this.output.connect(context.destination);
    if (kind === 'shell') {
      this.tone(context, now, 1620, 930, .055, .045, 'triangle');
      this.tone(context, now + .009, 820, 610, .046, .085);
      return;
    }
    if (kind === 'key' && this.profile === 'thock' && this.sample) {
      const strike = context.createBufferSource();
      strike.buffer = this.sample;
      strike.playbackRate.value = 1 + side * .035 + Math.random() * .035;
      strike.connect(this.output);
      strike.start(now);
      return;
    }
    if (kind === 'cheek' || kind === 'bubble' || kind === 'sparkle') {
      if (kind === 'cheek') this.tone(context, now, 790, 520, .033, .15);
      if (kind === 'bubble') this.tone(context, now, 330, 870, .04, .115);
      if (kind === 'sparkle') this.tone(context, now, 1320, 1570, .014, .21);
      return;
    }
    if (kind === 'celebrate') {
      this.tone(context, now, 660, 680, .034, .18);
      this.tone(context, now + .09, 880, 900, .03, .2);
      this.tone(context, now + .18, 1320, 1340, .022, .32);
      return;
    }
    if (kind === 'tickle') {
      this.tone(context, now, 570, 820, .026, .105);
      this.tone(context, now + .085, 760, 1080, .021, .14);
      return;
    }
    if (kind === 'pet') {
      this.tone(context, now, 660, 650, .04, .18);
      this.tone(context, now + .065, 880, 866, .035, .24);
      return;
    }
    if (kind === 'grumpy') {
      this.tone(context, now, 195, 132, .042, .11, 'triangle');
      this.tone(context, now + .075, 162, 114, .035, .12, 'triangle');
      return;
    }
    if (kind === 'surprised') {
      this.tone(context, now, 420, 780, .044, .095, 'sine');
      this.tone(context, now + .028, 760, 1020, .02, .07, 'sine');
      return;
    }
    if (!this.noise) {
      this.noise = context.createBuffer(1, Math.ceil(context.sampleRate * .045), context.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
    }
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';

    if (kind === 'mouse') {
      filter.frequency.value = this.profile === 'walnut' ? 2250 : 2720;
      filter.Q.value = 1.6;
      envelope.gain.setValueAtTime(.14, now);
      envelope.gain.exponentialRampToValueAtTime(.0001, now + .03);
      source.connect(filter).connect(envelope).connect(this.output);
      source.start(now);
      return;
    }

    if (this.profile === 'walnut') {
      filter.frequency.value = 920 + side * 110;
      filter.Q.value = 1.35;
      envelope.gain.setValueAtTime(.185, now);
      envelope.gain.exponentialRampToValueAtTime(.0001, now + .042);
      source.connect(filter).connect(envelope).connect(this.output);
      source.start(now);
      this.tone(context, now, 158 + side * 14, 68, .085, .078, 'sine');
    } else {
      filter.frequency.value = 2240 + side * 220;
      filter.Q.value = 1.75;
      envelope.gain.setValueAtTime(.165, now);
      envelope.gain.exponentialRampToValueAtTime(.0001, now + .028);
      source.connect(filter).connect(envelope).connect(this.output);
      source.start(now);
      this.tone(context, now, 340 + side * 28, 165, .052, .045, 'triangle');
      this.tone(context, now, 1360 + side * 80, 620, .018, .018, 'sine');
    }
  }

  dispose(): void {
    for (const button of this.controls) button.removeEventListener('click', this.toggle);
    window.removeEventListener('pointerdown', this.unlock, true);
    window.removeEventListener('keydown', this.unlock);
    window.removeEventListener('storage', this.sync);
    if (this.context) void this.context.close().catch(() => undefined);
  }
}
