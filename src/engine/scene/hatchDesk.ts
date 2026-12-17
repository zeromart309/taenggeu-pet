import * as THREE from 'three';

// A parent gate leaves layout, framing bounds and individual visibility choices intact.
export class HatchDesk extends THREE.Group {
  private revealAt?: number;

  reveal(now: number, reduced: boolean) {
    this.revealAt = reduced ? undefined : now;
  }

  renderFrame(hidden: boolean, now: number, draw: () => void) {
    if (hidden) this.revealAt = undefined;
    const opacity = hidden ? 0 : this.revealAt === undefined ? 1
      : THREE.MathUtils.smoothstep(now - this.revealAt, 0, 450);
    this.visible = opacity > 0;
    if (opacity === 1) this.revealAt = undefined;
    if (opacity === 0 || opacity === 1) return draw();

    // Keycaps share materials, highlights animate opacity and the mouse loads asynchronously.
    // Only borrow state for this draw, keeping opaque shadow casters off until fully visible.
    const originals = new Map<THREE.Material, { opacity: number; transparent: boolean }>();
    const casters: THREE.Mesh[] = [];
    this.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh)) return;
      if (mesh.castShadow) {
        casters.push(mesh);
        mesh.castShadow = false;
      }
      for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (originals.has(mat)) continue;
        originals.set(mat, { opacity: mat.opacity, transparent: mat.transparent });
        mat.transparent = true;
        mat.opacity *= opacity;
      }
    });
    try {
      draw();
    } finally {
      for (const [mat, state] of originals) Object.assign(mat, state);
      for (const mesh of casters) mesh.castShadow = true;
    }
  }
}
