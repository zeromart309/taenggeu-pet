// A single pending timer OR animation frame. Timers only bridge whole unused
// display ticks. The rAF timestamp remains the clock even when a timer is late.
export class FrameClock {
  private timer?: number;
  private raf?: number;
  private running = false;
  private parked = false;
  private last = 0;
  private due = 0;
  private period = 0;
  private refresh = 1000 / 60;
  private samples = 0;
  private sampleStart = 0;
  private probeAt = 0;
  private activeUntil = 0;
  readonly stats = import.meta.env?.DEV ? { callbacks: 0, timers: 0, frames: 0, interval: 0 } : undefined;

  private readonly cap: () => number;
  private readonly draw: (now: number, elapsed: number) => number;

  constructor(cap: () => number, draw: (now: number, elapsed: number) => number) {
    this.cap = cap;
    this.draw = draw;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.parked = false;
    this.last = performance.now();
    this.samples = this.probeAt = this.period = this.due = this.activeUntil = 0;
    this.request();
  }

  stop() {
    this.running = false;
    if (this.timer !== undefined) clearTimeout(this.timer);
    if (this.raf !== undefined) cancelAnimationFrame(this.raf);
    this.timer = this.raf = undefined;
  }

  wake = (urgent = false) => {
    if (!this.running) return;
    this.activeUntil = performance.now() + 200;
    if (this.parked) {
      this.parked = false;
      this.last = performance.now();
      this.due = urgent ? 0 : this.last + this.interval(this.cap());
      this.request();
      return;
    }
    // Repeated pointer/audio events must never bypass the user's frame cap.
    const fastest = this.interval(this.cap());
    const earliest = urgent ? 0 : this.last + fastest;
    if (!urgent && this.period <= fastest + .1) return;
    if (this.due <= earliest + .1) return;
    this.due = earliest;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.request();
    }
  };

  private interval(fps: number) {
    // Whole display ticks keep slow breathing and 75–120 Hz music even.
    // At 144 Hz retain active 60 fps by alternating two and three ticks.
    const ms = 1000 / fps;
    if (this.cap() === 24 || this.cap() === 45) return ms;
    return fps < 30 || (this.refresh < 14 && this.refresh >= 8)
      ? Math.ceil(ms / this.refresh - .03) * this.refresh : ms;
  }

  private request = () => {
    this.raf = requestAnimationFrame(this.tick);
  };

  private tick = (now: number) => {
    this.raf = undefined;
    if (!this.running) return;
    if (this.stats) this.stats.callbacks++;
    // Probe consecutive callbacks briefly, including after monitor changes.
    if (now >= this.probeAt) {
      if (!this.samples) this.sampleStart = now;
      if (++this.samples === 9) {
        const tick = (now - this.sampleStart) / 8;
        if (tick >= 3 && tick <= 20) this.refresh = 1000 / Math.round(1000 / tick);
        this.samples = 0;
        this.probeAt = now + 10000;
      }
    }
    if (now + this.refresh * .49 >= this.due) {
      const elapsed = Math.max(0, now - this.last);
      this.last = now;
      if (this.stats) {
        this.stats.frames++;
        this.stats.interval = elapsed;
      }
      const target = this.draw(now, elapsed / 1000);
      if (!this.running) return;
      // A stationary fullscreen pose needs no timer until an explicit wake.
      if (target === 0) {
        this.parked = true;
        return;
      }
      const fps = Math.min(this.cap(), now < this.activeUntil ? 60 : target);
      const period = this.interval(fps);
      // Carry fractional error, but discard missed deadlines after stalls.
      this.due = (this.period !== period || Math.abs(now - this.due) > this.refresh * .75
        ? now : this.due) + period;
      this.period = period;
    }
    const ticks = Math.floor((this.due - now) / this.refresh + .49);
    const wait = now + (ticks - .65) * this.refresh - performance.now();
    if (ticks < 2 || wait < 4 || this.samples) this.request();
    else this.timer = window.setTimeout(() => {
      this.timer = undefined;
      if (this.stats) this.stats.timers++;
      this.request();
    }, wait);
  };
}
