import * as THREE from 'three';
import type { HatchPhase } from './HatchShell';

type Point = (latitude: number, angle: number, padding: number) => number[];
const smooth = THREE.MathUtils.smoothstep;

// One repeat of a two-colour stranded knit. Each cell is a pair of yarn legs.
function knit() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const pattern = [
    '###############',
    '...............',
    '.......#.......',
    '....#..#..#....',
    '.....#.#.#.....',
    '......###......',
    '.#..#######..#.',
    '......###......',
    '.....#.#.#.....',
    '....#..#..#....',
    '.......#.......',
    '...............',
    '###############',
  ];
  ctx.scale(256 / 15, 256 / pattern.length);
  ctx.fillStyle = '#800d26';
  ctx.fillRect(0, 0, 15, pattern.length);
  ctx.lineCap = 'round';
  pattern.forEach((line, y) => [...line].forEach((cell, x) => {
    const white = cell === '#';
    ctx.fillStyle = white ? '#ffedcd' : '#ab122d';
    ctx.fillRect(x, y, 1.03, 1.03);
    for (const side of [-1, 1]) {
      ctx.strokeStyle = white ? '#fffdf1' : side > 0 ? '#d32a40' : '#bb1931';
      ctx.lineWidth = .35;
      ctx.beginPath();
      ctx.moveTo(x + .5 + side * .29, y + .16);
      ctx.lineTo(x + .5 + side * .06, y + .84);
      ctx.stroke();
    }
  }));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.x = 12;
  return texture;
}

// Sample the same elliptical rings as the shell, including the bow's folds.
// Padding lifts each strip along the body profile rather than toward the camera.
export function giftWrap(point: Point) {
  const group = new THREE.Group();
  const satin = new THREE.MeshStandardMaterial({ color: 0x97102b, roughness: .91, vertexColors: true, side: THREE.DoubleSide });
  const pine = new THREE.MeshStandardMaterial({ color: 0x176049, roughness: .82, side: THREE.DoubleSide });
  const knotMaterial = satin.clone();
  knotMaterial.vertexColors = false;
  const knot = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), knotMaterial);
  const angle = .32;
  const height = point(1, 0, 0)[1] - point(0, 0, 0)[1];
  knot.position.fromArray(point(.74, angle, .17));
  knot.scale.set(.055, .053, .052).multiplyScalar(height);
  group.add(knot);

  const velvet = satin.color.clone();
  const trim = new THREE.Color(0xffbf48);
  satin.color.setHex(0xffffff);
  function strip(steps: number, material: THREE.MeshStandardMaterial,
    sample: (u: number, v: number) => number[]) {
    const vertices: number[] = [], shades: number[] = [], indices: number[] = [];
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= 8; j++) {
        vertices.push(...sample(i / steps, j / 4 - 1));
        const shade = [.54, 1.28, .94, .84, .9, 1, 1.06, 1.36, .63][j];
        if (material === satin && (j === 1 || j === 7)) shades.push(trim.r, trim.g, trim.b);
        else shades.push(velvet.r * shade, velvet.g * shade, velvet.b * shade);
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
      const width = Math.sin(Math.PI * u) * (.7 + .3 * Math.cos(6 * Math.PI * u));
      return point(.789 + u * .11 + .03 * v * width,
        angle + dir * (u * .37 - .12 * v * width), .29 + width * .06 * (1 - Math.abs(v)));
    });
  }
  const gold = new THREE.MeshStandardMaterial({ color: 0xffbb3d, metalness: .38, roughness: .32 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x64300c });
  const berry = new THREE.MeshStandardMaterial({ color: 0xdb1026, roughness: .27 });
  const fleece = new THREE.MeshStandardMaterial({ color: 0xfff6df, roughness: 1 });
  const yarn = new THREE.MeshStandardMaterial({ map: knit(), side: THREE.DoubleSide });
  const sphere = new THREE.SphereGeometry(1, 20, 14);
  function ball<T extends THREE.Material>(parent: THREE.Object3D, mat: T, pos: number[], radius: number) {
    const mesh = new THREE.Mesh(sphere, mat);
    mesh.scale.setScalar(radius * height);
    mesh.position.fromArray(pos);
    parent.add(mesh);
    return mesh;
  }

  for (const side of [-1, 1]) {
    const bell = new THREE.Group();
    bell.position.fromArray(point(.682 + side * .006, angle + side * .106, .254));
    bell.rotation.set(.04, angle, side * .24);
    bell.scale.setScalar(height);
    group.add(bell);
    const outline = [[0,.045],[.022,.04],[.033,.025],[.038,-.009],[.048,-.023],
      [.048,-.031],[.041,-.033],[.036,-.025],[0,-.025]];
    bell.add(new THREE.Mesh(new THREE.LatheGeometry(outline.map(([r,y]) => new THREE.Vector2(r,y)), 32), gold));
    for (const [y,r,mat] of [[-.013,.041,dark],[-.02,.045,gold]] as const) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, .003, 8, 32), mat);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = y;
      bell.add(rim);
    }
    ball(bell, gold, [0,-.036,0], .014 / height);
  }
  for (const [x,y] of [[-.055,.789],[.058,.793],[0,.82]]) {
    ball(group, berry, point(y, angle + x, .284), .024);
  }

  const cuff = new THREE.Group();
  const band = strip(192, yarn, (u,v) => point(.252 + .079*v, u*Math.PI*2, .079 + .009*(1-v*v)));
  const uv: number[] = [];
  for (let i = 0; i <= 192; i++) for (let j = 0; j <= 8; j++) uv.push(i/192, j/8);
  band.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  cuff.add(band);

  const wire = (a: number, pad: number) => point(.38 - .023*Math.cos(6*a), a, pad);
  const cord = pine.clone();
  cuff.add(strip(192, cord, (u,v) => {
    const a = u*Math.PI*2;
    return point(.38 - .023*Math.cos(6*a) + .005*v, a, .083);
  }));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const glow = ctx.createRadialGradient(32,32,0,32,32,32);
  glow.addColorStop(0, '#ffffea');
  glow.addColorStop(.35, '#ffb01ccc');
  glow.addColorStop(1, '#ffa00000');
  ctx.fillStyle = glow;
  ctx.fillRect(0,0,64,64);
  const halo = new THREE.SpriteMaterial({map: new THREE.CanvasTexture(canvas), depthWrite: false});
  halo.map!.colorSpace = THREE.SRGBColorSpace;
  const bulbs = Array.from({length: 24}, (_, i) => {
    const bulb = ball(cuff, new THREE.MeshStandardMaterial({color: 0xbb6124}), wire(i*Math.PI/12, .102), .019);
    const light = new THREE.Sprite(halo);
    light.scale.setScalar(4.5);
    bulb.add(light);
    return bulb;
  });

  // The brim follows the actual crown. Sweep the cloth up and over to one side.
  const hat = new THREE.Group();
  const crown = point(.86, 0, 0)[1];
  const cloth = strip(96, knotMaterial.clone(), (u,v) => {
    const a = u*Math.PI*2, k = (v+1)/2;
    const [x,,z] = point(.86, a, .075);
    const r = (1-k) ** .78;
    return [x*r + height*.34*k*k, crown + height*(.32*Math.sin(k*2.52) + .023*Math.sin(a)*r), z*r];
  });
  hat.add(cloth);
  for (let i=0; i<36; i++) {
    const a = i*Math.PI/18;
    const pos = point(.855, a, .045);
    pos[1] += height*.023*Math.sin(a);
    ball(hat, fleece, pos, .05);
  }
  const tip = [.34*height, crown + .19*height, 0];
  ball(hat, fleece, tip, .078);
  for (let i=0; i<22; i++) {
    const a = i*2.4, y = i/11-1, r = Math.sqrt(1-y*y);
    ball(hat, fleece, tip.map((p,j) => p + .06*height*[r*Math.sin(a),y,r*Math.cos(a)][j]), .024);
  }

  // Batch the wool tufts on the brim and pompom into a single draw call.
  const tufts = hat.children.filter(child => child !== cloth);
  const wool = new THREE.InstancedMesh(sphere, fleece, tufts.length);
  tufts.forEach((tuft, i) => {
    tuft.updateMatrix();
    wool.setMatrixAt(i, tuft.matrix);
    tuft.removeFromParent();
  });
  hat.add(wool);

  const snow = new THREE.Group();
  const ice = new THREE.MeshBasicMaterial({color: 0xb4d9ed, transparent: true, depthWrite: false});
  for (let i=0; i<26; i++) ball(snow, i%3 ? ice : fleece, [0,0,0], .009 + .005*(i%3));
  const fades = [satin, gold, dark, berry, pine, knotMaterial];

  const cuffMaterials = [yarn, cord, ...bulbs.map(b => b.material)];
  return {
    group, cuff, hat, snow,
    update(phase: HatchPhase, t: number, gift: boolean, reduced: boolean) {
      const open = phase === 'open';
      const fade = open ? 1 - smooth(t, .68, 1.16) : 1;
      cuff.visible = gift && fade > 0;
      for (const mat of cuffMaterials) {
        mat.opacity = fade;
        mat.transparent = fade < 1;
      }
      halo.opacity = .76 * fade;
      bulbs.forEach((bulb,i) => {
        const delay = ((i + 6) % 24) * .011;
        const lit = phase === 'whole' ? 0 : phase === 'knock' ? smooth(t, delay, delay + .05) : 1;
        bulb.children[0].visible = lit > .5;
        bulb.material.emissive.setHex(0xffcf58).multiplyScalar(lit*2.6);
        bulb.scale.setScalar(height*(.015+.008*lit));
      });
      hat.visible = gift && open && t >= .13;
      // Let the cap unfold with the rising lid, keeping its brim fixed on the head.
      hat.scale.y = .4 + .6 * smooth(t, .13, .48);
      hat.position.y = crown * (1 - hat.scale.y);
      snow.visible = gift && open && !reduced && t < 1.95;
      if (snow.visible) snow.children.forEach((flake,i) => {
        const k = (t - ((i*17)%26)*.027)/1.25;
        flake.visible = k > 0 && k < 1;
        flake.scale.setScalar(height*(.009+.005*(i%3))*Math.sin(Math.PI*k));
        flake.position.set((i%2 ? 1 : -1)*(.43+.021*((i*7)%11))+.054*Math.sin(i*1.6+t*3),
          1.31-k*(.85+.1*(i%4)), .14*Math.cos(i)).multiplyScalar(height);
        flake.position.y += point(0,0,0)[1];
      });
      const loosen = phase === 'whole' ? 0 : phase === 'knock' ? smooth(t, 0, .31)
        : phase === 'crack' ? 1 + smooth(t, 0, .35) : 1;
      loops.children.forEach((hinge, i) => { hinge.rotation.z = (i ? -1 : 1) * loosen * .14; });
      const opacity = phase === 'open' ? 0 : phase === 'crack' ? 1 - smooth(t, .16, .61) : 1;
      group.visible = opacity > 0;
      for (const material of fades) {
        material.transparent = opacity < 1;
        material.opacity = opacity;
      }
    },
    dispose() {
      const resources = new Set<THREE.BufferGeometry | THREE.Material>();
      for (const root of [group, cuff, hat, snow]) {
        root.removeFromParent();
        root.traverse(mesh => {
          if (mesh instanceof THREE.Mesh) {
            resources.add(mesh.geometry);
            resources.add(mesh.material);
          }
        });
      }
      wool.dispose();
      halo.map?.dispose();
      halo.dispose();
      yarn.map?.dispose();
      resources.forEach(resource => resource.dispose());
    },
  };
}
