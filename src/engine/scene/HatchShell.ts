import * as THREE from 'three';

export type HatchPhase = 'whole' | 'knock' | 'reply' | 'crack' | 'open';

const smooth = THREE.MathUtils.smoothstep;

// Blender's BodyMesh is a series of elliptical latitude rings. Read those
// directly so every finish shares its own measured silhouette and pivot.
function profile(body: THREE.Mesh) {
  const position = body.geometry.getAttribute('position');
  const rings = new Map<number, { x: number; z: number }>();
  for (let i = 0; i < position.count; i++) {
    const y = Math.round(position.getY(i) * 10000) / 10000;
    const ring = rings.get(y) ?? { x: 0, z: 0 };
    ring.x = Math.max(ring.x, Math.abs(position.getX(i)));
    ring.z = Math.max(ring.z, Math.abs(position.getZ(i)));
    rings.set(y, ring);
  }
  const rows = [...rings].sort(([a], [b]) => a - b);
  const base = rows[0][0];
  const height = rows[rows.length - 1][0] - base;
  return (t: number, angle: number, padding: number) => {
    const y = base + t * height;
    let i = 1;
    while (i < rows.length - 1 && rows[i][0] < y) i++;
    const [lo, a] = rows[i - 1], [hi, b] = rows[i];
    const k = (y - lo) / (hi - lo);
    return [
      Math.sin(angle) * THREE.MathUtils.lerp(a.x, b.x, k) * (1 + padding),
      y + (t - .5) * padding * height,
      Math.cos(angle) * THREE.MathUtils.lerp(a.z, b.z, k) * (1 + padding),
    ];
  };
}

function surface(point: ReturnType<typeof profile>, part: 'whole' | 'lid' | 'cup' | 'light') {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const sides = 128;
  const teeth = [.51, .42, .54, .47, .56, .43, .52, .46, .55, .44, .54, .45, .5, .4, .56, .43];
  const row = (latitude: (edge: number) => number, padding: number, shade: number) => {
    const start = positions.length / 3;
    for (let j = 0; j < sides; j++) {
      const u = j * teeth.length / sides;
      const index = Math.floor(u);
      const edge = THREE.MathUtils.lerp(teeth[index], teeth[(index + 1) % teeth.length], u - index);
      const t = latitude(edge);
      positions.push(...point(t, 2 * Math.PI * j / sides, padding));
      const contact = shade * (.65 + .35 * smooth(t, 0, .34));
      const warmth = 1 - smooth(t, .13, .55);
      colors.push(contact, contact * (1 - .08 * warmth), contact * (1 - .22 * warmth));
      if (!start) continue;
      const a = start + j, b = start + (j + 1) % sides;
      indices.push(a - sides, b - sides, a, a, b - sides, b);
    }
  };
  if (part === 'light') {
    row(e => e - .05, .024, 1);
    row(e => e + .05, .024, 1);
  } else if (part === 'whole') {
    for (let i = 0; i <= 64; i++) row(() => .5 - .5 * Math.cos(Math.PI * i / 64), .065, 1);
  } else {
    // Walk from pole to cut, around a rounded lip and back down the inside.
    const pole = part === 'lid' ? 1 : 0;
    const sign = pole ? 1 : -1;
    for (let i = 0; i <= 32; i++) {
      const k = 1 - Math.cos(Math.PI * i / 64);
      row(e => THREE.MathUtils.lerp(pole, e + sign * .009, k), .065, i === 32 ? .89 : 1);
    }
    row(e => e, .055, 1.22);
    row(e => e, .024, .63);
    row(e => e, -.012, .48);
    row(e => e + sign * .012, -.018, .52);
    for (let i = 1; i <= 16; i++) row(e => THREE.MathUtils.lerp(e, pole, i / 16), -.008, .64);
    if (pole) indices.reverse();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Sample the same elliptical rings as the shell, including the bow's folds.
// Padding lifts each strip along the body profile rather than toward the camera.
function giftWrap(point: ReturnType<typeof profile>) {
  const group = new THREE.Group();
  const satin = new THREE.MeshStandardMaterial({ color: 0xad1c33, roughness: .67, vertexColors: true, side: THREE.DoubleSide });
  const pine = new THREE.MeshStandardMaterial({ color: 0x176049, roughness: .82, side: THREE.DoubleSide });
  const knotMaterial = satin.clone();
  knotMaterial.vertexColors = false;
  const knot = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), knotMaterial);
  const angle = .32;
  const height = point(1, 0, 0)[1] - point(0, 0, 0)[1];
  knot.position.fromArray(point(.74, angle, .17));
  knot.scale.set(.055, .053, .052).multiplyScalar(height);
  group.add(knot);

  function strip(steps: number, material: THREE.MeshStandardMaterial,
    sample: (u: number, v: number) => number[]) {
    const vertices: number[] = [], shades: number[] = [], indices: number[] = [];
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= 8; j++) {
        vertices.push(...sample(i / steps, j / 4 - 1));
        const shade = [.54, 1.28, .94, .84, .9, 1, 1.06, 1.36, .63][j];
        shades.push(shade, shade, shade);
        if (!i || !j) continue;
        const a = i * 9 + j;
        indices.push(a - 10, a - 1, a, a - 10, a, a - 9);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    if (material.vertexColors) geometry.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  strip(128, satin, (u, v) => point(.74 + .039 * v, angle + u * Math.PI * 2, .075 + .009 * (1 - v * v)));
  const loops = new THREE.Group();
  group.add(loops);
  for (const side of [-1, 1]) {
    const loop = strip(40, satin, (u, v) => {
      const s = Math.sin(Math.PI * u);
      return point(.74 + .053 * s + v * (.021 + .042 * s),
        angle + side * (.49 * s - .072 * s ** 6 * v * v + .025 * v), .126 + .18 * s * s + .088 * Math.sin(2 * Math.PI * u) + .018 * v * v);
    });
    // Hinge the loop at its knot when the wrapping slackens.
    const hinge = new THREE.Group();
    hinge.position.copy(knot.position);
    loop.position.copy(knot.position).negate();
    hinge.add(loop);
    loops.add(hinge);
    strip(18, satin, (u, v) => point(.74 - .12 * u + .018 * u ** 6 * Math.abs(v),
      angle + side * (.24 * u + .07 * v), .098 + .022 * Math.sin(Math.PI * u)));
  }
  for (const dir of [-1, 1]) {
    strip(24, pine, (u, v) => {
      const width = Math.sin(Math.PI * u) * (.8 + .2 * Math.cos(6 * Math.PI * u));
      return point(.764 + u * (.102 + dir * .032) + .025 * v * width,
        angle + u * (.23 - dir * .24) - .076 * v * width, .164 + width * .05 * (1 - Math.abs(v)));
    });
  }
  return {
    group,
    update(phase: HatchPhase, t: number) {
      const loosen = phase === 'whole' ? 0 : phase === 'knock' ? smooth(t, 0, .31)
        : phase === 'crack' ? 1 + smooth(t, 0, .35) : 1;
      loops.children.forEach((hinge, i) => { hinge.rotation.z = (i ? -1 : 1) * loosen * .14; });
      const opacity = phase === 'open' ? 0 : phase === 'crack' ? 1 - smooth(t, .16, .61) : 1;
      group.visible = opacity > 0;
      for (const material of [satin, pine, knotMaterial]) {
        material.transparent = opacity < 1;
        material.opacity = opacity;
      }
    },
    dispose() {
      group.traverse(mesh => { if (mesh instanceof THREE.Mesh) mesh.geometry.dispose(); });
      knotMaterial.dispose();
      satin.dispose();
      pine.dispose();
    },
  };
}

function contactShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const falloff = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  falloff.addColorStop(0, '#70472c70');
  falloff.addColorStop(.6, '#70472c30');
  falloff.addColorStop(1, '#70472c00');
  ctx.fillStyle = falloff;
  ctx.fillRect(0, 0, 64, 64);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.02, .92),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

export class HatchShell {
  readonly shadow = contactShadow();
  readonly group = new THREE.Group();
  private readonly point: ReturnType<typeof profile>;
  private wrap?: ReturnType<typeof giftWrap>;
  private readonly pivot = new THREE.Group();
  private readonly whole;
  private readonly lid;
  private readonly cup;
  private readonly light;
  private readonly chips;
  private readonly chipMaterial = new THREE.MeshStandardMaterial({ roughness: .9 });
  private readonly source: THREE.MeshStandardMaterial;
  private readonly ivory = new THREE.Color(0xfffbf1);

  constructor(readonly body: THREE.Mesh, slot?: THREE.Object3D) {
    let source: THREE.MeshStandardMaterial | undefined;
    slot?.traverseVisible(mesh => {
      if (mesh instanceof THREE.Mesh && mesh.material instanceof THREE.MeshStandardMaterial) source ??= mesh.material;
    });
    this.source = source ?? (body.material instanceof THREE.MeshStandardMaterial ? body.material : this.chipMaterial);
    this.point = profile(body);
    const piece = (part: 'whole' | 'lid' | 'cup') => {
      const material = this.source.clone();
      material.map = null;
      material.vertexColors = true;
      const mesh = new THREE.Mesh(surface(this.point, part), material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.pivot.add(mesh);
      return mesh;
    };
    this.group.matrixAutoUpdate = false;
    this.group.add(this.pivot);
    this.whole = piece('whole');
    this.lid = piece('lid');
    this.cup = piece('cup');
    this.light = new THREE.Mesh(surface(this.point, 'light'), new THREE.MeshBasicMaterial());
    this.pivot.add(this.light);
    this.chips = Array.from({ length: 5 }, () => {
      const chip = new THREE.Mesh(new THREE.OctahedronGeometry(.052), this.chipMaterial);
      this.pivot.add(chip);
      return chip;
    });
  }

  update(phase: HatchPhase, elapsed: number, reduced: boolean, lift: number, gift = false) {
    this.body.updateWorldMatrix(true, false);
    this.group.matrix.copy(this.body.matrixWorld);
    this.group.matrixWorldNeedsUpdate = true;
    const t = reduced ? 2 : Math.max(0, elapsed);
    const open = phase === 'open';
    if (gift && !this.wrap) this.wrap = giftWrap(this.point);
    if (this.wrap) {
      const parent = open || phase === 'crack' ? this.lid : this.whole;
      if (this.wrap.group.parent !== parent) parent.add(this.wrap.group);
      this.wrap.update(phase, t);
      this.wrap.group.visible &&= gift;
    }
    const split = phase === 'crack' || open;
    const rise = open ? smooth(t, 0, .52) : 0;
    const drop = open ? smooth(t, .12, .6) : 0;
    const pulse = phase === 'knock' || phase === 'reply' ? Math.sin(Math.PI * Math.min(1, t / .31)) : 0;
    this.pivot.rotation.z = pulse * (phase === 'reply' ? .095 : -.05);
    this.pivot.position.y = (phase === 'reply' ? .054 * pulse : 0) - lift;
    this.whole.visible = !split;
    this.cup.visible = this.lid.visible = split;
    this.light.visible = split && !open;
    const flash = phase === 'crack' ? Math.sin(Math.PI * Math.min(1, t / .73)) : 0;
    this.light.material.color.setHex(0xa8754b).lerp(this.ivory, flash);
    this.light.material.color.multiplyScalar(1 + flash * 1.5);
    const gap = open ? 1 : smooth(t, 0, .22);
    this.lid.position.y = gap * .018 + flash * .024 + rise * .44;
    this.lid.rotation.z = -.28 * rise;
    this.cup.position.y = -gap * .012 - drop * .045;
    // Let the cut edge relax outward, leaving a narrow visible inner wall.
    this.cup.scale.x = this.cup.scale.z = 1 + .035 * drop;
    for (const mesh of [this.whole, this.lid, this.cup]) {
      const material = mesh.material;
      material.color.copy(this.source.color).lerp(this.ivory, mesh === this.cup ? .35 : .63);
      material.emissive.setHex(0xffc458);
      material.emissiveIntensity = flash * .09;
      material.opacity = !open ? 1 : 1 - (mesh === this.lid ? smooth(t, .13, .49) : smooth(t, .68, 1.16));
      material.transparent = material.opacity < 1;
      mesh.visible &&= material.opacity > 0;
      mesh.castShadow = material.opacity > .55;
    }
    this.shadow.position.setFromMatrixPosition(this.group.matrix);
    this.shadow.position.y = .001;
    this.shadow.scale.setScalar(this.group.matrix.getMaxScaleOnAxis());
    this.shadow.material.opacity = this.cup.material.opacity * (1 - pulse * .36);
    this.chipMaterial.color.copy(this.source.color);
    this.chips.forEach((chip, i) => {
      chip.visible = open && t < .75;
      if (!chip.visible) return;
      const side = i % 2 ? 1 : -1;
      chip.position.set(side * (.37 + (.45 + i * .14) * t), .64 + (1.28 + .12 * i) * t - 4 * t * t, .16 - i * .09);
      chip.rotation.set(t * 9, i, side * t * 7);
      chip.scale.set(1, 1.4, .38).multiplyScalar(1 - smooth(t, .42, .7));
      chip.visible = chip.position.y > 0;
    });
    return open && t >= .13;
  }

  dispose() {
    this.wrap?.dispose();
    this.group.removeFromParent();
    this.shadow.removeFromParent();
    this.shadow.geometry.dispose();
    this.shadow.material.map?.dispose();
    this.shadow.material.dispose();
    for (const mesh of [this.whole, this.lid, this.cup, this.light]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.chipMaterial.dispose();
    for (const chip of this.chips) chip.geometry.dispose();
  }
}
