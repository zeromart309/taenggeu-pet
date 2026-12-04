import type { SoundProfileId } from '../../state/types';

const SOUND_KEY = 'taenggeu-sound-enabled';
const PROFILE_KEY = 'taenggeu-sound-profile';

export class SoundFx {
  private context?: AudioContext;
  private noise?: AudioBuffer;
  private lastKey = -Infinity;
  private lastChime = -Infinity;
  private enabled: boolean;
  private profile: SoundProfileId =
    localStorage.getItem(PROFILE_KEY) === 'walnut' ? 'walnut' : 'cream';
  private readonly controls = [...document.querySelectorAll<HTMLButtonElement>('[data-sound-toggle]')];

  constructor(private readonly usePreferences = false) {
    this.enabled = !usePreferences && localStorage.getItem(SOUND_KEY) === 'true';
    for (const button of this.controls) button.addEventListener('click', this.toggle);
    window.addEventListener('pointerdown', this.unlock);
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
    this.renderControls();
  }

  private readonly sync = (event: StorageEvent) => {
    if (event.key === SOUND_KEY && !this.usePreferences) {
      this.enabled = event.newValue === 'true';
      this.renderControls();
    } else if (event.key === PROFILE_KEY) {
      this.profile = event.newValue === 'walnut' ? 'walnut' : 'cream';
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
    wave.connect(envelope).connect(context.destination);
    wave.start(time);
    wave.stop(time + length);
  }

  getProfile(): SoundProfileId {
    return this.profile;
  }

  setProfile(profile: SoundProfileId): void {
    this.profile = profile === 'walnut' ? 'walnut' : 'cream';
    try {
      localStorage.setItem(PROFILE_KEY, this.profile);
    } catch {
      // ignore storage errors
    }
    this.renderControls();
  }

  play(kind: 'key' | 'mouse' | 'pet' | 'grumpy' | 'surprised', side: -1 | 1 = 1): void {
    const context = this.context;
    if (!this.enabled || context?.state !== 'running') return;
    const now = context.currentTime;
    if (kind === 'pet') {
      if (now - this.lastChime < .16) return;
      this.lastChime = now;
      this.tone(context, now, 660, 650, .04, .18);
      this.tone(context, now + .065, 880, 866, .035, .24);
      return;
    }
    if (kind === 'grumpy') {
      if (now - this.lastChime < .16) return;
      this.lastChime = now;
      this.tone(context, now, 195, 132, .042, .11, 'triangle');
      this.tone(context, now + .075, 162, 114, .035, .12, 'triangle');
      return;
    }
    if (kind === 'surprised') {
      if (now - this.lastChime < .16) return;
      this.lastChime = now;
      this.tone(context, now, 420, 780, .044, .095, 'sine');
      this.tone(context, now + .028, 760, 1020, .02, .07, 'sine');
      return;
    }
    if (now - this.lastKey < .035) return;
    this.lastKey = now;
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
      source.connect(filter).connect(envelope).connect(context.destination);
      source.start(now);
      return;
    }

    if (this.profile === 'walnut') {
      filter.frequency.value = 920 + side * 110;
      filter.Q.value = 1.35;
      envelope.gain.setValueAtTime(.185, now);
      envelope.gain.exponentialRampToValueAtTime(.0001, now + .042);
      source.connect(filter).connect(envelope).connect(context.destination);
      source.start(now);
      this.tone(context, now, 158 + side * 14, 68, .085, .078, 'sine');
    } else {
      filter.frequency.value = 2240 + side * 220;
      filter.Q.value = 1.75;
      envelope.gain.setValueAtTime(.165, now);
      envelope.gain.exponentialRampToValueAtTime(.0001, now + .028);
      source.connect(filter).connect(envelope).connect(context.destination);
      source.start(now);
      this.tone(context, now, 340 + side * 28, 165, .052, .045, 'triangle');
      this.tone(context, now, 1360 + side * 80, 620, .018, .018, 'sine');
    }
  }

  dispose(): void {
    for (const button of this.controls) button.removeEventListener('click', this.toggle);
    window.removeEventListener('pointerdown', this.unlock);
    window.removeEventListener('keydown', this.unlock);
    window.removeEventListener('storage', this.sync);
    if (this.context) void this.context.close().catch(() => undefined);
  }
}
