import { Box3, Group, type Object3D, Vector3 } from 'three';

export function createEyePivots(root: Object3D) {
  // The model can load before the first render or just after a scale change.
  // Box3 and worldToLocal must see the same character slot transform on both sides.
  root.updateWorldMatrix(true, true);
  const pivots = [];
  for (const side of ['Left', 'Right']) {
    for (const prefix of ['Eye', 'FocusedEye', 'RoundEye']) {
      const eye = root.getObjectByName(prefix + side);
      const parent = eye?.parent;
      if (!eye || !parent) continue;
      const center = new Box3().setFromObject(eye).getCenter(new Vector3());
      parent.worldToLocal(center);
      const pivot = new Group();
      pivot.name = `${eye.name}_Pivot`;
      pivot.position.copy(center);
      parent.add(pivot);
      eye.position.sub(center);
      pivot.add(eye);
      pivots.push({ pivot, baseY: center.y });
    }
  }
  return pivots;
}
