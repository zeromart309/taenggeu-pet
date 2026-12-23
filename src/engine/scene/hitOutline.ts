import * as THREE from 'three';

// A small support polygon for each independently moving object. Never read
// back GPU pixels or include shadows, feedback particles or the canvas itself.
const normals = Array.from({ length: 24 }, (_, i) => {
  const angle = i * Math.PI / 12;
  return [Math.cos(angle), Math.sin(angle)];
});
const samples = new WeakMap<THREE.BufferGeometry, THREE.Vector3[]>();
function vertices(geometry: THREE.BufferGeometry) {
  const cached = samples.get(geometry);
  if (cached) return cached;
  const attribute = geometry.getAttribute('position');
  const points: THREE.Vector3[] = [];
  const stride = Math.max(1, Math.ceil(attribute.count / 160));
  for (let i = 0; i < attribute.count; i += stride) {
    points.push(new THREE.Vector3().fromBufferAttribute(attribute, i));
  }
  samples.set(geometry, points);
  return points;
}

export function projectOutlines(camera: THREE.Camera, canvas: HTMLCanvasElement,
  roots: THREE.Object3D[], group: (object: THREE.Mesh) => number) {
  const rect = canvas.getBoundingClientRect();
  const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const groups = new Map<number, number[]>();
  for (const root of roots) root.traverseVisible(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const id = group(object);
    if (id < 0) return;
    let limits = groups.get(id);
    if (!limits) groups.set(id, limits = normals.map(() => -Infinity));
    matrix.multiplyMatrices(view, object.matrixWorld);
    for (const vertex of vertices(object.geometry)) {
      point.copy(vertex).applyMatrix4(matrix);
      const x = rect.left + (1 + point.x) * rect.width / 2;
      const y = rect.top + (1 - point.y) * rect.height / 2;
      for (let i = 0; i < normals.length; i++) {
        const n = normals[i];
        limits[i] = Math.max(limits[i], x * n[0] + y * n[1]);
      }
    }
  });
  // Small allowance for breathing, pointer travel and mesh sampling.
  return [...groups.values()].filter(l => Number.isFinite(l[0])).map(limits =>
    normals.map(([a, b], i) => {
      const j = (i + 1) % normals.length;
      const [c, d] = normals[j];
      const u = limits[i] + 4, v = limits[j] + 4;
      return [Math.round((u*d - v*b) / (a*d - b*c)), Math.round((v*a - u*c) / (a*d - b*c))];
    }));
}
