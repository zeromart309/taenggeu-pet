import type { Habit } from './focus';
export type FocusMotion = Habit | `${Habit}-done` | 'complete' | 'enter' | 'think';
import type { ExpressionId, PetAnimationState, Zone } from './types';

export type { Zone } from './types';
type IdleGesture = 'none' | 'glance' | 'yawn' | 'stretch' | 'hum';
type Mood = Exclude<ExpressionId, 'auto' | 'idle' | 'closed'>;
type Reaction = 'surprised' | 'grumpy';
type PointerDelta = { time: number; dx: number; dy: number; distance: number };

export type AudioBeat = { bpm: number; energy: number; beat: boolean };
export type MusicMode = 'off' | 'normal' | 'taeyeon';

export interface PetStateSnapshot {
  focusMotion: FocusMotion | null;
  lift: number;
  musicMode: MusicMode;
  musicBpm: number;
  musicBeat: number | null;
  musicPulse: boolean | null;
  musicNote: boolean;
  musicEnergy: number;
  musicSway: number;
  musicNod: number;
  musicExpression: 'cozy' | null;
  state: PetAnimationState;
  blinking: boolean;
  blinkClose: number;
  dozeClose: number;
  gazeTargetX: number;
  gazeTargetY: number;
  typingHeat: number;
  petBounce: number;
  activeSide: -1 | 1;
  pointerNX: number;
  pointerNY: number;
  powerSaveActive: boolean;
  moodOverride: Mood | 'closed' | null;
  justTriggeredSurprised: boolean;
  justTriggeredGrumpy: boolean;
  dragging: boolean;
  dragTiltX: number;
  dragTiltZ: number;
  idleSeconds: number;
  idleGesture: IdleGesture;
  lastZone: Zone;
  footKick: number;
  yawning: boolean;
  roll: number;
  idleTiltX: number;
  idleTiltY: number;
  idleLookCozy: boolean;
  recommendedPosture: 'standing' | 'sitting';
}

export class PetStateMachine {
  private musicMode: MusicMode = 'off';
  private musicBpm = 100;
  private musicBeat = 0;
  private live?: AudioBeat;
  private signalAge = Infinity;
  private noteAge = Infinity;
  private lastDownbeat = -1;
  private tempo = 100;
  private energy = 0;
  private phaseError = 0;
  private impulse = 0;
  private accent = 0;

  public setAudioBeat(pulse: AudioBeat | null): void {
    if (!pulse || !this.musicPlaying) {
      this.live = undefined;
      this.signalAge = Infinity;
      this.phaseError = this.impulse = 0;
      return;
    }
    if (!Number.isFinite(pulse.bpm) || !Number.isFinite(pulse.energy)) return;
    this.signalAge = 0;
    const live = this.live ??= { bpm: 0, energy: 0, beat: false };
    live.bpm = Math.min(165, Math.max(65, pulse.bpm));
    live.energy = Math.min(1, Math.max(0, pulse.energy));
    live.beat ||= !!pulse.beat;
  }

  public get musicPlaying(): boolean {
    return this.musicMode !== 'off';
  }

  public setMusic(mode: MusicMode, bpm = 100): void {
    if (mode !== this.musicMode) {
      this.musicBeat = 0;
      this.lastDownbeat = -1;
      this.noteAge = Infinity;
    }
    this.musicMode = mode;
    this.musicBpm = bpm;
    if (mode === 'off') {
      this.setAudioBeat(null);
      this.energy = this.accent = 0;
    }
    if (!this.live && !this.energy) this.tempo = bpm;
  }

  private privacyActive = false;
  private powerSaveActive = false;
  private dragging = false;
  private forcedPreview: PetAnimationState | null = null;
  private expressionPreview = false;
  private typingUntil = 0;
  private pettingUntil = 0;
  private typingHeat = 0;
  private petBounce = 0;
  private activeSide: -1 | 1 = -1;
  private pointerNX = 0.5;
  private pointerNY = 0.5;
  private cursorActiveAt = -Infinity;
  private hasPointerSample = false;
  private pointerDeltas: PointerDelta[] = [];
  private shakeCooldownUntil = 0;
  private taps: { time: number; zone: Zone }[] = [];
  private mood: Mood | null = null;
  private moodUntil = 0;
  private reaction: Reaction | null = null;
  private dragTargetX = 0;
  private dragTargetZ = 0;
  private dragTiltX = 0;
  private dragTiltZ = 0;
  private nextBlink = 2.4 + Math.random() * 2.2;
  private doubleBlinkQueued = false;
  private nextSaccade = 2.8 + Math.random() * 2.0;
  private saccadeTargetX = 0;
  private saccadeTargetY = 0;
  private nextIdleLook = 7 + Math.random() * 4;
  private idleLookStart = -Infinity;
  private idleLookSide = 1;
  private stroke?: { start: number; time: number; region: Zone; x: number; y: number;
    peakX: number; peakY: number; reach: number };
  private lastStroke = -Infinity;
  private headStreak = 0;
  private stroking = false;
  private zone: Zone = 'head';
  private gesture = 0;
  private lastInput = 0;
  private elapsed = 0;

  public setPrivacy(active: boolean): void {
    if (active === this.privacyActive) return;
    this.privacyActive = active;
    this.resetInteraction();
  }

  public isPrivacyActive(): boolean {
    return this.privacyActive || this.forcedPreview === 'privacy';
  }

  public setPowerSave(active: boolean): void {
    if (active === this.powerSaveActive) return;
    this.powerSaveActive = active;
    this.resetInteraction();
  }

  public setDragging(dragging: boolean, vx = 0, vy = 0): void {
    if (this.dragging !== dragging) this.resetPointerTracking();
    if (dragging) this.cancelStroke();
    this.dragging = dragging;
    this.dragTargetX = this.dragTargetZ = 0;
    if (!dragging || this.interactionsBlocked()) return;

    this.onActivity();
    const maxTilt = .18;
    this.dragTargetX = Math.max(-maxTilt, Math.min(maxTilt, vy * .00018));
    this.dragTargetZ = Math.max(-maxTilt, Math.min(maxTilt, -vx * .00018));
    if (Math.hypot(vx, vy) > 650 && !this.activeReaction()) {
      this.setMood('shy', .8);
    }
  }

  public setForcedPreview(state: PetAnimationState | null): void {
    if (state === this.forcedPreview) return;
    this.forcedPreview = state;
    this.resetInteraction();
    if (state === 'petting') this.petBounce = 1;
  }

  public setExpressionPreview(active: boolean): void {
    if (active === this.expressionPreview) return;
    this.expressionPreview = active;
    this.resetInteraction();
  }

  public triggerIdleGesture(gesture: 0 | 1 | 2 | 3): boolean {
    if (this.interactionsBlocked()) return false;
    this.cancelStroke();
    this.stroking = false;
    this.mood = this.reaction = null;
    this.taps = [];
    this.typingUntil = this.typingHeat = this.pettingUntil = this.petBounce = 0;
    if (this.elapsed - this.lastInput >= 36) {
      this.lastInput = this.elapsed - 4;
    }
    this.gesture = gesture;
    this.idleLookStart = this.elapsed;
    this.idleLookSide *= -1;
    this.nextIdleLook = this.elapsed + 7 + Math.random() * 4;
    return true;
  }

  public onActivity(): void {
    if (this.interactionsBlocked()) return;
    if (this.elapsed - this.lastInput >= 42) this.resetPointerTracking();
    this.lastInput = this.elapsed;
    this.nextIdleLook = this.elapsed + 7 + Math.random() * 4;
    this.idleLookStart = -Infinity;
  }

  public onKeyDown(side: -1 | 1): void {
    if (this.interactionsBlocked()) return;
    this.onActivity();
    this.activeSide = side;
    this.typingUntil = this.elapsed + 0.55;
    this.typingHeat = Math.min(1, this.typingHeat + 0.22);
  }

  public resetPointerTracking(): void {
    this.hasPointerSample = false;
    this.pointerDeltas = [];
  }

  public onPointerMove(nx: number, ny: number): void {
    const dx = nx - this.pointerNX;
    const dy = ny - this.pointerNY;
    this.pointerNX = nx;
    this.pointerNY = ny;
    if (this.interactionsBlocked() || this.dragging || this.elapsed - this.lastInput >= 42) return;
    if (this.hasPointerSample && dx === 0 && dy === 0) return;
    this.cursorActiveAt = this.elapsed;
    this.onActivity();
    if (!this.hasPointerSample) {
      this.hasPointerSample = true;
      return;
    }

    const distance = Math.hypot(dx, dy);
    if (distance < .007) return;
    const cutoff = this.elapsed - .65;
    this.pointerDeltas = this.pointerDeltas.filter((sample) => sample.time >= cutoff);
    this.pointerDeltas.push({ time: this.elapsed, dx, dy, distance });
    if (this.elapsed < this.shakeCooldownUntil || this.activeReaction()) return;

    let travel = 0;
    let reversals = 0;
    let reverseTravel = 0;
    let previous: PointerDelta | undefined;
    for (const sample of this.pointerDeltas) {
      travel += sample.distance;
      if (previous && sample.dx * previous.dx + sample.dy * previous.dy < -.5 * sample.distance * previous.distance) {
        reversals++;
        reverseTravel += sample.distance;
      }
      previous = sample;
    }
    if (reversals >= 2 && travel >= .23 && reverseTravel >= .045) {
      this.cancelStroke();
      this.setMood('surprised', 2.5);
      this.reaction = 'surprised';
      this.shakeCooldownUntil = this.elapsed + 1.5;
      this.pointerDeltas = [];
    }
  }

  private inFocus = false;
  private nextThought = 0;

  public get focused(): boolean { return this.inFocus; }
  public set focused(active: boolean) {
    if (this.inFocus === active) return;
    this.inFocus = active;
    if (!active && (this.motion === 'enter' || this.motion === 'think')) this.motion = null;
    if (active && !this.motion) this.playFocusMotion('enter');
  }

  private motion: FocusMotion | null = null;
  private motionStart = 0;

  public playFocusMotion(motion: FocusMotion | null): boolean {
    if (this.interactionsBlocked()) return false;
    if (motion) {
      this.onActivity();
      this.pettingUntil = 0;
    }
    this.motion = motion;
    if (motion && this.focused) this.nextThought = this.elapsed + 18 + Math.random() * 14;
    this.motionStart = this.elapsed;
    return true;
  }

  public cancelStroke(): void {
    this.stroke = undefined;
    this.headStreak = 0;
  }

  // CSS pixels and monotonic milliseconds. Track the farthest point on the
  // outbound leg so tiny changes of direction cannot add up to a reversal.
  public onStroke(zone: Zone | null, x: number, y: number, now: number): boolean {
    if (this.interactionsBlocked() || this.dragging || this.activeReaction()) {
      this.cancelStroke();
      return false;
    }
    const path = this.stroke;
    // Bridge a short gap between toes without counting empty space as motion.
    if (path?.region === 'feet' && (zone === null || zone === 'belly') && now - path.time <= 150) return false;
    if (!zone) {
      this.cancelStroke();
      return false;
    }
    const head = zone === 'head';
    const region = zone === 'cheek' ? 'belly' : zone;
    if (!path || path.region !== region || now - path.time > 300 || now - path.start > 1200) {
      this.headStreak = 0;
      this.stroke = { start: now, time: now, region, x, y, peakX: x, peakY: y, reach: 0 };
      return false;
    }
    path.time = now;
    // If contact began mid-sweep, use the first short turn as the origin.
    if (path.reach < 14 && (x - path.x) * (path.peakX - path.x) + (y - path.y) * (path.peakY - path.y) < 0) {
      path.x = path.peakX;
      path.y = path.peakY;
      path.reach = 0;
    }
    const reach = Math.hypot(x - path.x, y - path.y);
    if (reach > path.reach) {
      path.peakX = x;
      path.peakY = y;
      path.reach = reach;
      return false;
    }
    if (path.reach < 14 || now - path.start < 320 || now - this.lastStroke < 700) return false;
    const back = ((path.peakX - x) * (path.peakX - path.x)
      + (path.peakY - y) * (path.peakY - path.y)) / path.reach;
    if (back < 12 || path.reach + back < 36) return false;

    // The return leg starts the next stroke, even when recognition lands
    // halfway through the sweep.
    this.stroke = {
      start: now, time: now, region, x: path.peakX, y: path.peakY,
      peakX: x, peakY: y, reach: Math.hypot(x - path.peakX, y - path.peakY),
    };
    this.headStreak = head ? this.headStreak + 1 : 0;
    this.lastStroke = now;
    this.onActivity();
    this.stroking = true;
    this.zone = zone;
    this.pettingUntil = this.elapsed + .85;
    const adored = this.headStreak >= 3;
    this.setMood(adored ? 'heart' : head || zone === 'feet' ? 'happy' : zone === 'cheek' ? 'shy' : 'cozy', adored ? 2.2 : .85);
    return true;
  }

  public onDirectPet(zone: Zone = 'head'): boolean {
    this.cancelStroke();
    this.stroking = false;
    if (this.interactionsBlocked() || this.dragging) return false;
    this.onActivity();
    if (this.mood === 'broken-heart' && this.activeReaction()) return false;
    this.taps = this.taps.filter(({ time }) => this.elapsed - time <= 2.6);
    this.taps.push({ time: this.elapsed, zone });
    const count = this.taps.length;
    if (this.activeReaction() && (this.mood === 'sad' && count < 6 || this.mood === 'grumpy' && count < 5)) return false;
    if (count >= 4) {
      this.pettingUntil = this.petBounce = 0;
      const mood = count >= 6 ? 'broken-heart' : count === 5 ? 'sad' : 'grumpy';
      this.setMood(mood, 2.6);
      this.reaction = mood === 'grumpy' ? mood : null;
      if (count >= 6) this.taps = [];
      return false;
    }
    if (this.activeReaction()) return false;

    this.pettingUntil = this.elapsed + .85;
    this.petBounce = 1;
    this.zone = zone;
    const adored = count === 3 && this.taps.every((tap) => tap.zone === 'head');
    this.setMood(adored ? 'heart' : zone === 'cheek' ? 'shy' : 'happy', adored ? 2.2 : .85);
    return true;
  }

  private interactionsBlocked(): boolean {
    return this.privacyActive || this.powerSaveActive || this.forcedPreview !== null || this.expressionPreview;
  }

  private activeReaction(): boolean {
    return this.elapsed < this.moodUntil && (
      this.mood === 'grumpy' || this.mood === 'surprised' || this.mood === 'sad' || this.mood === 'broken-heart'
    );
  }

  private setMood(mood: Mood, duration: number): void {
    this.mood = mood;
    this.moodUntil = this.elapsed + duration;
  }

  public suspend(): void {
    const lastInput = this.lastInput;
    this.dragging = false;
    this.resetInteraction();
    this.lastInput = lastInput;
    this.setAudioBeat(null);
  }

  public resume(seconds: number): void {
    // Age inactivity independently of the frozen animation and beat phases.
    this.lastInput -= Math.max(0, seconds);
  }

  private resetInteraction(): void {
    this.motion = null;
    this.cancelStroke();
    this.stroking = false;
    this.mood = this.reaction = null;
    this.taps = [];
    this.resetPointerTracking();
    this.typingUntil = this.typingHeat = this.pettingUntil = this.petBounce = 0;
    this.onActivity();
  }

  public step(dt: number, listening = false, musicDt = dt): PetStateSnapshot {
    this.elapsed += dt;
    this.typingHeat = Math.max(0, this.typingHeat - dt * 0.85);
    this.petBounce = Math.max(0, this.petBounce - dt * 2.8);
    const dragging = this.dragging && !this.interactionsBlocked();
    if (dragging) this.onActivity();
    const dragDamping = 1 - Math.exp(-dt * 10);
    this.dragTiltX += ((dragging ? this.dragTargetX : 0) - this.dragTiltX) * dragDamping;
    this.dragTiltZ += ((dragging ? this.dragTargetZ : 0) - this.dragTiltZ) * dragDamping;

    const concentrating = this.focused && !this.interactionsBlocked();
    const idleSeconds = this.elapsed - this.lastInput;
    let state: PetAnimationState = 'idle';
    if (this.isPrivacyActive()) {
      state = 'privacy';
    } else if (this.forcedPreview) {
      state = this.forcedPreview;
    } else if (this.powerSaveActive || (!listening && !concentrating && !this.expressionPreview && idleSeconds >= 42)) {
      state = 'sleep';
    } else if (!this.activeReaction() && this.elapsed < this.pettingUntil) {
      state = 'petting';
    } else if (this.elapsed < this.typingUntil) {
      state = 'typing';
    }

    // Keep panting until the 12-second reminder expires or the user responds.
    const duration = this.motion === 'water' ? 12 : this.motion === 'water-done' ? 2.6
      : this.motion === 'eyes' ? 3 : this.motion === 'enter' ? .76 : 1.8;
    let progress = (this.elapsed - this.motionStart) / duration;
    if (progress >= 1 || this.interactionsBlocked() || dragging || state === 'petting') this.motion = null;
    if (concentrating && !this.motion && !dragging && state === 'idle' && !this.activeReaction()
        && this.elapsed >= this.nextThought) {
      this.motion = 'think';
      this.motionStart = this.elapsed;
      this.nextThought = this.elapsed + 22 + Math.random() * 20;
      progress = 0;
    }
    const focusMotion = this.motion;
    const phaseAngle = focusMotion ? Math.PI * progress : 0;
    const ease = Math.sin(phaseAngle) ** 2;
    let lift = 0;
    let pitch = 0;
    let sway = 0;
    let face: PetStateSnapshot['moodOverride'] = null;
    switch (focusMotion) {
      case 'enter':
        pitch = -.14 * Math.sin(phaseAngle * 2) + .06 * progress;
        lift = .039 * Math.sin(phaseAngle) * (1 - progress);
        face = 'focused';
        break;
      case 'think':
        sway = -.17 * Math.min(1, ease * 1.65);
        pitch = .06 - .11 * ease;
        face = 'focused';
        break;
      case 'complete':
        lift = (progress < .5 ? .15 : .115) * Math.sin(phaseAngle * 2) ** 2;
        sway = .12 * Math.sin(phaseAngle * 2) * ease;
        face = progress < .5 ? 'happy' : 'heart';
        break;
      case 'stretch-done':
        lift = .08 * Math.sin(phaseAngle * 3) ** 2 * (1 - .65 * progress);
        sway = .11 * Math.sin(phaseAngle * 4) * ease;
        face = 'happy';
        break;
      case 'water': {
        const lean = Math.min(1, Math.sin(phaseAngle) * 10);
        const breath = Math.sin(phaseAngle * 30);
        pitch = (.13 + .026 * breath) * lean;
        sway = .052 * Math.sin(phaseAngle * 8) * lean;
        lift = .009 * (1 - breath) * lean;
        face = 'thirsty';
        break;
      }
      case 'water-done': {
        const sip = Math.min(1, (this.elapsed - this.motionStart) / 1.15) * Math.PI;
        // Two small upward catches, each with a brief tremble at the crest.
        const swallow = Math.sin(2 * sip) ** 4;
        const tremble = swallow * Math.sin(20 * sip);
        pitch = -.17 * Math.sin(sip) - .15 * swallow + .023 * tremble + .06 * ease;
        sway = .055 * Math.sin(4 * sip) * Math.sin(sip) + .014 * tremble;
        lift = .018 * swallow;
        face = sip < Math.PI ? 'gulp' : 'cozy';
        break;
      }
      case 'stretch':
        pitch = -.22 * ease;
        sway = .15 * Math.sin(phaseAngle * 2) * ease;
        lift = .035 * ease;
        face = 'cozy';
        break;
      case 'eyes':
        pitch = .09 * ease;
        face = progress < .8 ? 'closed' : 'cozy';
        break;
      case 'eyes-done':
        sway = -.12 * ease;
        face = 'cozy';
        break;
    }
    const working = concentrating && !focusMotion && state !== 'petting';
    if (working) pitch = (state === 'typing' ? .02 : .06) + .014 * Math.sin(this.elapsed * 2);
    const naturallyIdle = !focusMotion && !concentrating && state === 'idle' && !this.interactionsBlocked() && !dragging && !this.activeReaction();
    if (naturallyIdle && this.elapsed >= this.nextIdleLook) {
      this.idleLookStart = this.elapsed;
      this.idleLookSide *= -1;
      // Quiet glance, yawn, stretch or humming sway.
      this.gesture = Math.floor(Math.random() * 4);
      this.nextIdleLook = this.elapsed + 7 + Math.random() * 4;
    }
    const lookProgress = (this.elapsed - this.idleLookStart) / 1.9;
    const look = naturallyIdle && lookProgress < 1 ? Math.sin(Math.PI * lookProgress) : 0;
    const idleGesture: IdleGesture = look > 0
      ? (['glance', 'yawn', 'stretch', 'hum'][this.gesture] as IdleGesture)
      : 'none';
    const phase = Math.PI * Math.max(0, 1 - (this.pettingUntil - this.elapsed) / .85);
    const stroke = this.stroking && state === 'petting';
    const tickled = state === 'petting' && this.zone === 'feet' && !dragging && !this.interactionsBlocked();
    const footKick = tickled ? Math.sin(phase * 6) * Math.sin(phase) : 0;
    const roll = tickled ? -.085 * footKick : stroke ? (this.zone === 'head' ? .065 : .09) * Math.sin(phase * 2)
      : state === 'petting'
      ? this.zone === 'cheek' ? .13 * Math.sin(phase)
        : this.zone === 'belly' ? .20 * Math.sin(phase * 5) * (1 - phase / Math.PI)
          : .055 * Math.sin(phase * 2)
      : this.gesture === 3 && look ? .095 * look * Math.sin(lookProgress * Math.PI * 4) : 0;
    const idleLookCozy = idleSeconds >= 18 || look > .6;
    const moodOverride = this.interactionsBlocked() || state === 'sleep'
      ? null
      : this.elapsed < this.moodUntil ? this.mood : look > .55 && this.gesture === 3 ? 'happy' : naturallyIdle && idleLookCozy ? 'cozy' : null;
    const recommendedPosture = state === 'privacy' || state === 'sleep' || (naturallyIdle && idleSeconds > 12)
      ? 'sitting'
      : 'standing';
    const reaction = this.reaction;
    this.reaction = null;

    // Smooth cursor tracking: active within 2.8s of pointer motion, tanh saturation + gentler upward limit
    const tracksPointer = state === 'idle' || state === 'typing' || (state === 'petting' && !this.activeReaction());
    const cursorFresh = this.elapsed - this.cursorActiveAt < 2.8;
    let gazeTargetX = 0;
    let gazeTargetY = 0;
    if (working) {
      gazeTargetY = -.48;
      gazeTargetX = Math.sin(this.elapsed * 1.6) * .12;
    } else if (tracksPointer && cursorFresh) {
      const dx = Math.max(-1, Math.min(1, (this.pointerNX - 0.5) * 2));
      const dyUp = Math.max(-1, Math.min(1, (0.5 - this.pointerNY) * 2));
      gazeTargetX = Math.tanh(dx * 1.25);
      gazeTargetY = Math.tanh(dyUp * (dyUp > 0 ? 0.72 : 1.0));
    } else if (naturallyIdle && idleSeconds < 16) {
      if (this.elapsed >= this.nextSaccade) {
        const glance = Math.random() < 0.45 ? 0 : (Math.random() - 0.5) * 0.44;
        this.saccadeTargetX = glance;
        this.saccadeTargetY = glance === 0 ? 0 : (Math.random() - 0.45) * 0.22;
        this.nextSaccade = this.elapsed + 2.4 + Math.random() * 2.2;
      }
      gazeTargetX = this.saccadeTargetX;
      gazeTargetY = this.saccadeTargetY;
    }

    // Natural 155ms blink curve with occasional double-blink
    const allowBlink = (state === 'idle' || state === 'typing') && !this.activeReaction();
    if (!allowBlink && this.elapsed > this.nextBlink - 0.25) {
      this.nextBlink = this.elapsed + 0.75;
    }
    let blinkClose = 0;
    if (allowBlink && this.elapsed >= this.nextBlink) {
      const bt = this.elapsed - this.nextBlink;
      if (bt < 0.155) {
        blinkClose = Math.sin((bt / 0.155) * Math.PI);
      } else if (!this.doubleBlinkQueued && Math.random() < 0.2) {
        this.doubleBlinkQueued = true;
        this.nextBlink = this.elapsed + 0.11;
      } else {
        this.doubleBlinkQueued = false;
        this.nextBlink = this.elapsed + 2.6 + Math.random() * 3.2;
      }
    }
    const dozeClose = !listening && naturallyIdle && idleSeconds >= 12
      ? Math.min(1, (idleSeconds - 12) / 6)
      : 0;

    // One sway per two beats, with a short dip on each downbeat.
    const dancing = this.musicPlaying && state !== 'sleep' && state !== 'privacy';
    this.signalAge += dt;
    this.noteAge += dt;
    if (!dancing || (this.live && this.signalAge > .85)) this.setAudioBeat(null);
    const onset = !!this.live?.beat;
    if (onset) {
      this.phaseError = Math.round(this.musicBeat) - this.musicBeat;
      this.impulse = 1;
    }
    if (this.live) this.live.beat = false;
    const damp = 1 - Math.exp(-musicDt * 8);
    this.tempo += ((this.live?.bpm ?? this.musicBpm) - this.tempo) * damp;
    this.energy += ((this.live?.energy ?? 0) - this.energy) * damp;
    this.accent += (this.impulse - this.accent) * (1 - Math.exp(-musicDt * 22));
    this.impulse *= Math.exp(-musicDt * 11);
    // Pull toward the nearest downbeat without reversing the sway.
    const correction = Math.max(-musicDt, Math.min(musicDt, this.phaseError * damp));
    this.phaseError -= correction;
    if (dancing) this.musicBeat = (this.musicBeat + musicDt * this.tempo / 60 + correction) % 8;
    // Follow the same phase as the nod, including wraparound. A live stream
    // without an onset must never produce a synthetic downbeat.
    const downbeat = Math.floor(this.musicBeat);
    const musicNote = dancing && this.noteAge >= .26 && (this.live ? onset : downbeat !== this.lastDownbeat);
    if (musicNote) this.noteAge = 0;
    this.lastDownbeat = downbeat;
    const angle = this.musicBeat * Math.PI;
    const musicExpression = dancing && this.musicMode === 'taeyeon' && state === 'idle' && !dragging
      ? 'cozy'
      : null;

    return {
      musicMode: this.musicMode,
      musicBpm: Math.round(this.tempo),
      musicPulse: this.live ? onset : null,
      musicNote,
      musicEnergy: this.energy,
      musicBeat: dancing ? this.musicBeat : null,
      musicSway: dancing ? (.064 + this.energy * .025) * Math.sin(angle) : 0,
      musicNod: dancing ? (.082 + .02 * this.energy) * Math.cos(angle) ** 4 + .045 * this.accent : 0,
      musicExpression,
      state,
      blinking: allowBlink && blinkClose > 0.56,
      blinkClose,
      dozeClose: working ? 0 : dozeClose,
      gazeTargetX,
      gazeTargetY,
      typingHeat: this.typingHeat,
      petBounce: this.petBounce,
      activeSide: this.activeSide,
      pointerNX: this.pointerNX,
      pointerNY: this.pointerNY,
      powerSaveActive: this.powerSaveActive,
      moodOverride: face ?? moodOverride ?? (working ? 'focused' : null),
      focusMotion,
      lift,
      justTriggeredSurprised: reaction === 'surprised',
      justTriggeredGrumpy: reaction === 'grumpy',
      dragging,
      dragTiltX: this.dragTiltX,
      dragTiltZ: this.dragTiltZ,
      idleSeconds,
      idleGesture,
      lastZone: this.zone,
      footKick,
      yawning: this.gesture === 1 && look > .6,
      roll: roll + sway,
      idleTiltX: pitch + (stroke && this.zone === 'head' ? .075 * Math.sin(phase) : (this.gesture === 2 ? -.15 : this.gesture === 1 ? .10 : -.05) * look),
      idleTiltY: .15 * look * this.idleLookSide,
      idleLookCozy: naturallyIdle && idleLookCozy,
      recommendedPosture,
    };
  }
}
