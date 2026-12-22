import type { PetStateSnapshot } from '../../state/petStateMachine';
import type { ExpressionId } from '../../state/types';

export function eyePose(snap: PetStateSnapshot, forced: ExpressionId, antialias: boolean) {
  const cozy = snap.state === 'petting' || (snap.state === 'typing' && snap.typingHeat > .6);
  // Natural blinks stay on the same gaze pivots. Switching to the sleep lids
  // mid-curve snaps the eyes to a different outline and loses subpixel strokes.
  const expression = snap.state === 'privacy' ? 'closed'
    : forced !== 'auto' ? forced
    : snap.state === 'sleep' ? 'closed'
    : snap.moodOverride ?? snap.musicExpression ?? (cozy ? 'cozy' : 'idle');
  // Leave more coverage on single-sample canvases at small desktop sizes.
  const blink = snap.blinkClose * (antialias ? .70 : .55);
  const squish = expression === 'focused' ? blink
    : expression === 'idle' ? Math.max(blink, snap.dozeClose * .36) : 0;
  return { expression, squish };
}
