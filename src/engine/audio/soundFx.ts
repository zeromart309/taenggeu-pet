const SOUND_KEY = 'taenggeu-sound-enabled';

export class SoundFx {
  private context?: AudioContext;
  private noise?: AudioBuffer;
  private lastKey = -Infinity;
  private lastChime = -Infinity;
  private enabled = localStorage.getItem(SOUND_KEY) === 'true';
  private readonly controls = [...document.querySelectorAll<HTMLButtonElement>('[data-sound-toggle]')];

  constructor() {
    for (const button of this.controls) button.addEventListener('click', this.toggle);
    window.addEventListener('pointerdown', this.unlock);
    window.addEventListener('keydown', this.unlock);
    window.addEventListener('storage', this.sync);
    this.renderControls();
  }

  private renderControls(): void {
    const text = this.enabled ? '音效：开' : '音效：关';
    for (const button of this.controls) {
      button.setAttribute('aria-pressed', String(this.enabled));
      const label = button.querySelector('[data-sound-label]');
      if (label) label.textContent = text;
      else button.textContent = text;
    }
  }

  private readonly sync = (event: StorageEvent) => {
    if (event.key !== SOUND_KEY) return;
    this.enabled = event.newValue === 'true';
    this.renderControls();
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

  private tone(context: AudioContext, time: number, hz: number, endHz: number, gain: number, length: number): void {
    const wave = context.createOscillator();
    const envelope = context.createGain();
    wave.frequency.setValueAtTime(hz, time);
    wave.frequency.exponentialRampToValueAtTime(endHz, time + length);
    envelope.gain.setValueAtTime(gain, time);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    wave.connect(envelope).connect(context.destination);
    wave.start(time);
    wave.stop(time + length);
  }

  play(kind: 'key' | 'mouse' | 'pet', side: -1 | 1 = 1): void {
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
    filter.frequency.value = kind === 'mouse' ? 2650 : 1740 + side * 210;
    envelope.gain.setValueAtTime(.16, now);
    envelope.gain.exponentialRampToValueAtTime(.0001, now + .035);
    source.connect(filter).connect(envelope).connect(context.destination);
    source.start(now);
    if (kind === 'key') this.tone(context, now, 230 + side * 23, 100, .06, .065);
  }

  dispose(): void {
    for (const button of this.controls) button.removeEventListener('click', this.toggle);
    window.removeEventListener('pointerdown', this.unlock);
    window.removeEventListener('keydown', this.unlock);
    window.removeEventListener('storage', this.sync);
    if (this.context) void this.context.close().catch(() => undefined);
  }
}
