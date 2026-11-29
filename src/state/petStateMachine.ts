import type { PetAnimationState } from '../state/types';

export interface PetStateSnapshot {
  state: PetAnimationState;
  blinking: boolean;
  typingHeat: number;
  petBounce: number;
  activeSide: -1 | 1;
  pointerNX: number;
  pointerNY: number;
  powerSaveActive: boolean;
}

export class PetStateMachine {
  private privacyActive = false;
  private powerSaveActive = false;
  private dragging = false;
  private forcedPreview: PetAnimationState | null = null;
  private typingUntil = 0;
  private pettingUntil = 0;
  private typingHeat = 0;
  private petBounce = 0;
  private activeSide: -1 | 1 = -1;
  private pointerNX = 0.5;
  private pointerNY = 0.5;
  private elapsed = 0;

  public setPrivacy(active: boolean): void {
    this.privacyActive = active;
    if (active) {
      this.typingHeat = 0;
      this.typingUntil = 0;
    }
  }

  public isPrivacyActive(): boolean {
    return this.privacyActive || this.forcedPreview === 'privacy';
  }

  public setPowerSave(active: boolean): void {
    this.powerSaveActive = active;
  }

  public setDragging(dragging: boolean): void {
    this.dragging = dragging;
  }

  public setForcedPreview(state: PetAnimationState | null): void {
    this.forcedPreview = state;
    if (state === 'privacy') {
      this.typingHeat = 0;
      this.typingUntil = 0;
    }
    if (state === 'petting') {
      this.petBounce = 1.0;
    }
  }

  public onKeyDown(side: -1 | 1): void {
    this.activeSide = side;
    this.typingUntil = this.elapsed + 0.55;
    this.typingHeat = Math.min(1, this.typingHeat + 0.22);
  }

  public onPointerMove(nx: number, ny: number): void {
    this.pointerNX = nx;
    this.pointerNY = ny;
  }

  public onDirectPet(): void {
    this.pettingUntil = this.elapsed + 0.85;
    this.petBounce = 1.0;
  }

  public step(dt: number): PetStateSnapshot {
    this.elapsed += dt;
    this.typingHeat = Math.max(0, this.typingHeat - dt * 0.85);
    this.petBounce = Math.max(0, this.petBounce - dt * 2.8);

    let state: PetAnimationState = 'idle';
    if (this.isPrivacyActive()) {
      state = 'privacy';
    } else if (this.forcedPreview) {
      state = this.forcedPreview;
    } else if (this.dragging || this.elapsed < this.pettingUntil) {
      state = 'petting';
    } else if (this.elapsed < this.typingUntil) {
      state = 'typing';
    } else if (this.powerSaveActive) {
      state = 'sleep';
    }

    const cycle = this.elapsed % 4.4;
    const blinking = (state === 'idle' || state === 'typing') && cycle >= 4.24;

    return {
      state,
      blinking,
      typingHeat: this.typingHeat,
      petBounce: this.petBounce,
      activeSide: this.activeSide,
      pointerNX: this.pointerNX,
      pointerNY: this.pointerNY,
      powerSaveActive: this.powerSaveActive,
    };
  }
}
