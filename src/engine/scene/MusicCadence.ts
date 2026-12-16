/** Avoid alternating one and two display ticks on ProMotion (e.g. 80 Hz at a 60 fps cap). */
export class MusicCadence {
  private start = 0;
  private previous = 0;
  private ticks = 0;
  private hz = 0;
  private remaining = 0;

  /** null leaves scheduling to the normal time-based limiter. */
  frame(now: number, cap: number, active: boolean): boolean | null {
    if (!active) {
      this.ticks = this.hz = this.remaining = 0;
      return null;
    }
    // Drop the estimate promptly when ProMotion changes rate or the app resumes.
    if (this.hz && Math.abs((now - this.previous) * this.hz - 1000) > 350) {
      this.hz = this.ticks = 0;
    }
    this.previous = now;
    if (this.ticks === 0) this.start = now;
    if (++this.ticks === 25) {
      const measured = 24000 / (now - this.start);
      this.hz = measured > 70 && measured < 125 ? Math.min(120, Math.round(measured / 5) * 5) : 0;
      this.ticks = 0;
    }
    if (!this.hz) {
      this.remaining = 0;
      return null;
    }
    if (this.remaining > 0) {
      this.remaining--;
      return false;
    }
    this.remaining = Math.ceil(this.hz / cap) - 1;
    return true;
  }
}
