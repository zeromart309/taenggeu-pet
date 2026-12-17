import * as THREE from 'three';
import type { PetStateSnapshot } from '../../state/petStateMachine';

type Kind = 'heart' | 'sparkle' | 'sleep' | 'key' | 'desk' | 'anger' | 'note' | 'warmNote' | 'glint';

const noteShapes = ['quarter', 'eighth', 'pair', 'sixteenths'] as const;
type NoteShape = typeof noteShapes[number];

function drawNote(ctx: CanvasRenderingContext2D, shape: NoteShape, warm: boolean): void {
  const path = new Path2D();
  function stem(x: number, y: number, top: number): void {
    path.moveTo(x, y);
    path.ellipse(x - 9, y, 13, 9, -.42, 0, Math.PI * 2);
    path.rect(x - 4, top, 7, y - top);
  }
  if (shape === 'quarter' || shape === 'eighth') {
    const x = shape === 'quarter' ? 9 : -2;
    stem(x, 19, -29);
    if (shape === 'eighth') {
      path.moveTo(1, -29);
      path.bezierCurveTo(7, -17, 32, -17, 21, 6);
      path.quadraticCurveTo(20, -6, 1, -10);
    }
  } else {
    stem(-9, 22, -21);
    stem(27, 14, -29);
    for (const y of shape === 'pair' ? [-21] : [-21, -6]) {
      path.moveTo(-13, y);
      path.lineTo(30, y - 8);
      path.lineTo(30, y + 2);
      path.lineTo(-13, y + 10);
    }
  }
  ctx.fillStyle = '#1f1a17';
  if (warm) {
    ctx.shadowColor = '#ffc457';
    ctx.shadowBlur = 15;
    ctx.fill(path);
    ctx.shadowColor = '#fff2c6';
    ctx.shadowBlur = 5;
  }
  ctx.fill(path);
}

function texture(kind: Kind, shape: NoteShape = 'quarter'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(48, 48);
  ctx.beginPath();
  if (kind === 'heart') {
    ctx.fillStyle = '#f59ab7';
    ctx.moveTo(0, 31);
    ctx.bezierCurveTo(-9, 21, -44, 1, -33, -17);
    ctx.bezierCurveTo(-25, -33, -8, -31, 0, -16);
    ctx.bezierCurveTo(8, -31, 25, -33, 33, -17);
    ctx.bezierCurveTo(44, 1, 9, 21, 0, 31);
    ctx.fill();
  } else if (kind === 'note' || kind === 'warmNote') {
    drawNote(ctx, shape, kind === 'warmNote');
  } else if (kind === 'anger') {
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(-31, -12);
      ctx.quadraticCurveTo(-9, -10, -12, -31);
      ctx.strokeStyle = '#691524';
      ctx.lineWidth = 13;
      ctx.stroke();
      ctx.strokeStyle = '#ff5361';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.rotate(Math.PI / 2);
    }
  } else if (kind === 'sleep') {
    ctx.fillStyle = '#9d90cf';
    ctx.font = 'bold 34px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Zzz', 0, 0);
  } else {
    ctx.fillStyle = kind === 'key' ? '#f1b66a' : kind === 'glint' ? '#fff5cf' : '#c6a3e6';
    if (kind === 'glint') {
      ctx.shadowColor = '#ffb632';
      ctx.shadowBlur = 10;
    }
    for (let i = 0; i < 4; i++) {
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(5, -7, 0, -36);
      ctx.quadraticCurveTo(-5, -7, 0, 0);
      ctx.rotate(Math.PI / 2);
    }
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export class ParticleFx {
  readonly group = new THREE.Group();
  private readonly textures = {
    heart: texture('heart'), sparkle: texture('sparkle'), sleep: texture('sleep'), key: texture('key'),
    anger: texture('anger'), glint: texture('glint'),
  };
  private readonly notes = {
    note: noteShapes.map(shape => texture('note', shape)),
    warmNote: noteShapes.map(shape => texture('warmNote', shape)),
  };
  limit = 16;
  private readonly pool = Array.from({ length: 16 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.textures.heart, depthWrite: false, toneMapped: false }));
    sprite.visible = false;
    this.group.add(sprite);
    return { sprite, kind: 'heart' as Kind, age: 0, life: 1, energy: 0, drift: 0, size: 0, orbitAngle: null as number | null };
  });
  private state: PetStateSnapshot['state'] = 'idle';
  private lastMotion: PetStateSnapshot['focusMotion'] = null;
  private lastShape = -1;
  private cooldown = 0;
  private keyCooldown = 0;
  private wheelCooldown = 0;
  private readonly wheelPosition = new THREE.Vector3();
  private pendingKey?: THREE.Vector3;

  preload(renderer: THREE.WebGLRenderer): void {
    for (const map of Object.values(this.textures)) renderer.initTexture(map);
    for (const maps of Object.values(this.notes)) for (const map of maps) renderer.initTexture(map);
  }

  keyDown(target: THREE.Vector3): void {
    if (this.limit) this.pendingKey = target;
  }

  private inputSparkle({ x, y, z }: THREE.Vector3, offsetX = 0): void {
    this.spawn('desk', x + offsetX, y + .10, z, .38, .14);
  }

  wheel(anchor: THREE.Object3D | null): void {
    if (!anchor || this.wheelCooldown > 0) return;
    this.inputSparkle(anchor.getWorldPosition(this.wheelPosition));
    this.wheelCooldown = .20;
  }

  clear(): void {
    this.pendingKey = undefined;
    this.cooldown = this.keyCooldown = this.wheelCooldown = 0;
    for (const p of this.pool) p.sprite.visible = false;
  }

  hasActiveParticles(): boolean {
    return this.pendingKey !== undefined || this.pool.some(({ sprite }) => sprite.visible);
  }

  private spawn(kind: Kind, x: number, y: number, z: number, life: number, size: number, orbitAngle: number | null = null, drift = (Math.random() - 0.5) * .23, energy = 0): void {
    if (!this.limit) return;
    const p = this.pool.find(({ sprite }, i) => i < this.limit && !sprite.visible)
      ?? (kind === 'anger' || orbitAngle !== null
        ? this.pool.find((entry, i) => i < this.limit && entry.kind !== 'anger' && entry.orbitAngle === null)
        : undefined);
    if (!p) return;
    Object.assign(p, { kind, age: 0, life, size, orbitAngle, drift, energy });
    if (kind === 'note' || kind === 'warmNote') {
      const choices = this.notes[kind];
      const count = this.lastShape < 0 ? choices.length : choices.length - 1;
      this.lastShape = (this.lastShape + 1 + Math.floor(Math.random() * count)) % choices.length;
      p.sprite.material.map = choices[this.lastShape];
    } else {
      p.sprite.material.map = this.textures[kind === 'desk' ? 'key' : kind];
    }
    p.sprite.material.rotation = 0;
    p.sprite.material.opacity = 0;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.setScalar(size);
    p.sprite.visible = true;
  }

  step(dt: number, snap: PetStateSnapshot, crown: THREE.Vector3, hideDesk = false): void {
    if (snap.state !== this.state) {
      this.state = snap.state;
      this.cooldown = 0;
    }
    const beat = snap.musicBeat === null ? -1 : Math.floor(snap.musicBeat);
    const warm = snap.musicMode === 'taeyeon';
    if (snap.musicNote) {
      const side = beat % 2 ? -1 : 1;
      const x = crown.x + side * (.48 + Math.random() * .09);
      const y = crown.y - .16;
      const z = crown.z + .12;
      const drift = (Math.random() - .5) * .23;
      const size = .23 + snap.musicEnergy * .06 + Math.random() * .04;
      this.spawn(warm ? 'warmNote' : 'note', x, y, z, 1.35, size, null, drift, snap.musicEnergy);
      if (warm) this.spawn('glint', x + side * size * .42, y + size * .26, z, 1.35, size * .42, null, drift, snap.musicEnergy);
    }
    if (snap.focusMotion !== this.lastMotion) {
      this.cooldown = 0;
      this.lastMotion = snap.focusMotion;
    }
    this.cooldown -= dt;
    const satisfied = snap.focusMotion === 'water-done' && snap.moodOverride === 'cozy';
    if (this.cooldown <= 0 && satisfied) {
      for (const side of [-1, 1]) {
        this.spawn('heart', crown.x + side * .24, crown.y, crown.z + .2, 1, .15);
      }
      this.cooldown = .8;
    }
    this.keyCooldown -= dt;
    this.wheelCooldown -= dt;
    if (snap.justTriggeredSurprised) {
      for (let i = 0; i < 6; i++) {
        this.spawn('sparkle', crown.x, crown.y + .14, crown.z, .95, .19, i * Math.PI / 3);
      }
    }
    if (snap.justTriggeredGrumpy) {
      this.spawn('anger', crown.x + .19, crown.y + .14, crown.z + .25, 1.35, .29);
    }
    if (this.cooldown <= 0 && (snap.state === 'petting' || snap.moodOverride === 'heart' || snap.focusMotion === 'complete')) {
      const x = crown.x + (Math.random() - .5) * .55;
      if (snap.moodOverride !== 'happy' || snap.focusMotion !== 'complete') this.spawn('heart', x, crown.y - .03, crown.z + .21, 1.15, .18);
      this.spawn(snap.focusMotion === 'complete' ? 'key' : 'sparkle', 2 * crown.x - x, crown.y + .06, crown.z + .24, .80, .14);
      this.cooldown = .32;
    }
    if (this.cooldown <= 0 && snap.state === 'sleep') {
      this.spawn('sleep', crown.x + .18, crown.y - .02, crown.z + .14, 1.9, .24);
      this.cooldown = .9;
    }
    if (!hideDesk && this.pendingKey && snap.state === 'typing' && this.keyCooldown <= 0) {
      this.inputSparkle(this.pendingKey, snap.activeSide * .045);
      this.keyCooldown = .075;
    }
    this.pendingKey = undefined;
    for (const p of this.pool) {
      if (!p.sprite.visible) continue;
      p.age += dt;
      const progress = p.age / p.life;
      if ((hideDesk && p.kind === 'desk') || progress >= 1 || snap.state === 'privacy' || (p.kind === 'sleep' && snap.state !== 'sleep')
          || (p.kind === 'note' && (beat < 0 || warm))
          || ((p.kind === 'warmNote' || p.kind === 'glint') && (beat < 0 || !warm))
          || (p.kind === 'anger' && snap.moodOverride !== 'grumpy')
          || ((p.kind === 'heart' || p.orbitAngle !== null) &&
            (snap.moodOverride === 'grumpy' || snap.moodOverride === 'sad' || snap.moodOverride === 'broken-heart'))) {
        p.sprite.visible = false;
        continue;
      }
      p.sprite.material.opacity = .9 * Math.min(1, progress * 9, (1 - progress) * 2.6);
      p.sprite.scale.setScalar(p.size * (.85 + progress * .32));
      if (p.kind === 'note' || p.kind === 'warmNote' || p.kind === 'glint') {
        const wave = Math.sin(progress * 6 + p.drift * 16);
        const fade = Math.min(1, .6 + progress * 7, (1 - progress) * 2.6);
        p.sprite.material.opacity = fade * fade * (3 - 2 * fade);
        p.sprite.material.rotation = p.drift + wave * .16;
        p.sprite.position.x += (p.drift + wave * .07) * dt;
        const kick = Math.max(0, 1 - p.age / .24);
        p.sprite.position.y += (.33 + kick * (.1 + .24 * p.energy)) * dt;
        p.sprite.scale.setScalar(p.size * (.85 + progress * .32 + kick * (.14 + .2 * p.energy)));
        if (p.kind === 'glint') {
          const twinkle = Math.sin(progress * Math.PI * 2) ** 2;
          p.sprite.material.opacity *= twinkle;
          p.sprite.scale.setScalar(p.size * (.55 + .45 * twinkle));
        }
      } else if (p.orbitAngle !== null) {
        const angle = p.orbitAngle + progress * 4;
        const radius = .15 + progress * .45;
        p.sprite.position.set(
          crown.x + Math.cos(angle) * radius,
          crown.y + .17 + Math.sin(angle) * radius * .55 + progress * .25,
          crown.z + .3 + Math.sin(angle) * .1,
        );
      } else {
        p.sprite.position.x += p.drift * dt;
        p.sprite.position.y += (p.kind === 'sleep' || p.kind === 'anger' ? .21 : .33) * dt;
      }
    }
  }

  dispose(): void {
    for (const p of this.pool) p.sprite.material.dispose();
    for (const map of Object.values(this.textures)) map.dispose();
    for (const maps of Object.values(this.notes)) for (const map of maps) map.dispose();
    this.group.clear();
  }
}
