export const minute = 60_000;
export const defaults = { water: 45, stretch: 60, eyes: 30 };
export type Habit = keyof typeof defaults;
export const habits = Object.keys(defaults) as Habit[];
export const actions = ['25', '45', 'custom', 'toggle', 'stop'] as const;
export type Action = typeof actions[number];

export class FocusClock {
  duration = 0;
  deadline = 0;
  paused = 0;
  due = new Map<Habit, number>();
  nextBubble = 0;

  private counted = false;

  takeCompletion(now: number) {
    if (!this.deadline || now < this.deadline || this.counted) return false;
    this.counted = true;
    return true;
  }

  command(action: Action, custom: number, now: number) {
    if (action === 'toggle') {
      if (this.paused) {
        this.deadline = now + this.paused;
        this.paused = 0;
      } else if (this.deadline > now) {
        this.paused = this.deadline - now;
        this.deadline = 0;
      }
      return;
    }
    this.paused = 0;
    this.counted = false;
    this.duration = action === 'stop' ? 0 : minute * (action === 'custom' ? custom : Number(action));
    this.deadline = this.duration ? now + this.duration : 0;
  }

  pending(now: number): Habit | 'complete' | undefined {
    if (this.deadline && now >= this.deadline) return 'complete';
    if (now < this.nextBubble) return;
    return habits.filter(h => this.due.has(h) && this.due.get(h)! <= now)
      .sort((a,b) => this.due.get(a)! - this.due.get(b)!)[0];
  }

  schedule(h: Habit, minutes: number, now: number) {
    if (minutes) this.due.set(h, now + minutes * minute);
    else this.due.delete(h);
  }
}
