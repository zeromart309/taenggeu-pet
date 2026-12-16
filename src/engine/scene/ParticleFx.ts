import * as THREE from 'three';
import type { PetStateSnapshot } from '../../state/petStateMachine';

type Kind = 'drop' | 'heart' | 'sparkle' | 'sleep' | 'key' | 'anger' | 'note' | 'violet' | 'silver';

function texture(kind: Kind): THREE.CanvasTexture {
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
  } else if (kind === 'drop') {
    const water = ctx.createLinearGradient(0, -38, 0, 32);
    water.addColorStop(0, '#e3fbff');
    water.addColorStop(.7, '#69cfff');
    water.addColorStop(1, '#b6efff');
    ctx.moveTo(0, -38);
    ctx.bezierCurveTo(7, -20, 26, -9, 26, 7);
    ctx.bezierCurveTo(26, 41, -26, 41, -26, 7);
    ctx.bezierCurveTo(-26, -9, -7, -20, 0, -38);
    ctx.fillStyle = water;
    ctx.fill();
    ctx.strokeStyle = '#4fb6ef';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(-10, 3, 5, 10, .4, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
  } else if (kind === 'note') {
    ctx.fillStyle = '#ab87d9';
    ctx.beginPath();
    ctx.ellipse(-13, 19, 17, 12, -.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-5, -29, 9, 48);
    ctx.beginPath();
    ctx.moveTo(4, -29);
    ctx.quadraticCurveTo(32, -19, 23, 1);
    ctx.quadraticCurveTo(17, -11, 4, -12);
    ctx.fill();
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
    ctx.fillStyle = kind === 'key' ? '#f1b66a' : kind === 'silver' ? '#d4def6'
      : kind === 'violet' ? '#b18bea' : '#c6a3e6';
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
    drop: texture('drop'), heart: texture('heart'), sparkle: texture('sparkle'), sleep: texture('sleep'), key: texture('key'),
    anger: texture('anger'), note: texture('note'), violet: texture('violet'), silver: texture('silver'),
  };
  private readonly pool = Array.from({ length: 16 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false, toneMapped: false }));
    sprite.visible = false;
    this.group.add(sprite);
    return { sprite, kind: 'heart' as Kind, age: 0, life: 1, drift: 0, size: 0, orbitAngle: null as number | null };
  });
  private state: PetStateSnapshot['state'] = 'idle';
  private lastMotion: PetStateSnapshot['focusMotion'] = null;
  private musicPair = -1;
  private cooldown = 0;
  private keyCooldown = 0;
  private wheelCooldown = 0;
  private readonly wheelPosition = new THREE.Vector3();
  private pendingKey?: THREE.Vector3;

  keyDown(target: THREE.Vector3): void {
    this.pendingKey = target;
  }

  private inputSparkle({ x, y, z }: THREE.Vector3, offsetX = 0): void {
    this.spawn('key', x + offsetX, y + .10, z, .38, .14);
  }

  wheel(anchor: THREE.Object3D | null): void {
    if (!anchor || this.wheelCooldown > 0) return;
    this.inputSparkle(anchor.getWorldPosition(this.wheelPosition));
    this.wheelCooldown = .20;
  }

  hasActiveParticles(): boolean {
    return this.pendingKey !== undefined || this.pool.some(({ sprite }) => sprite.visible);
  }

  private spawn(kind: Kind, x: number, y: number, z: number, life: number, size: number, orbitAngle: number | null = null): void {
    const p = this.pool.find(({ sprite }) => !sprite.visible)
      ?? (kind === 'anger' || orbitAngle !== null
        ? this.pool.find((entry) => entry.kind !== 'anger' && entry.orbitAngle === null)
        : undefined);
    if (!p) return;
    Object.assign(p, { kind, age: 0, life, size, orbitAngle, drift: (Math.random() - 0.5) * .23 });
    p.sprite.material.map = this.textures[kind];
    p.sprite.material.needsUpdate = true;
    p.sprite.material.opacity = 0;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.setScalar(size);
    p.sprite.visible = true;
  }

  step(dt: number, snap: PetStateSnapshot, crown: THREE.Vector3): void {
    if (snap.state !== this.state) {
      this.state = snap.state;
      this.cooldown = 0;
    }
    // Compare beat pairs on rendered frames so skipped frames never lose a cue.
    const pair = snap.musicBeat === null ? -1 : Math.floor(snap.musicBeat / 2);
    if (pair >= 0 && pair !== this.musicPair) {
      const side = pair % 2 ? -1 : 1;
      this.spawn('note', crown.x + side * .46, crown.y - .16, crown.z + .12, 1.35, .19);
      if (snap.musicMode === 'taeyeon') {
        this.spawn('violet', crown.x - side * .42, crown.y - .12, crown.z + .12, 1.4, .21);
        this.spawn('silver', crown.x - side * .56, crown.y - .2, crown.z + .12, 1.15, .15);
      }
    }
    this.musicPair = pair;
    if (snap.focusMotion !== this.lastMotion) {
      this.cooldown = 0;
      this.lastMotion = snap.focusMotion;
    }
    this.cooldown -= dt;
    const satisfied = snap.focusMotion === 'water-done' && snap.moodOverride === 'cozy';
    if (this.cooldown <= 0 && (snap.focusMotion === 'water' || satisfied)) {
      for (const side of [-1, 1]) {
        const x = crown.x + side * (.39 + Math.random() * .17);
        this.spawn('drop', x, crown.y - .29 + Math.random() * .17, crown.z + .27, 1.16, .18);
        if (satisfied) this.spawn('heart', crown.x + side * .24, crown.y, crown.z + .2, 1, .15);
      }
      this.cooldown = .4;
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
      this.spawn('sparkle', 2 * crown.x - x, crown.y + .06, crown.z + .24, .80, .14);
      this.cooldown = .32;
    }
    if (this.cooldown <= 0 && snap.state === 'sleep') {
      this.spawn('sleep', crown.x + .18, crown.y - .02, crown.z + .14, 1.9, .24);
      this.cooldown = .9;
    }
    if (this.pendingKey && snap.state === 'typing' && this.keyCooldown <= 0) {
      this.inputSparkle(this.pendingKey, snap.activeSide * .045);
      this.keyCooldown = .075;
    }
    this.pendingKey = undefined;
    for (const p of this.pool) {
      if (!p.sprite.visible) continue;
      p.age += dt;
      const progress = p.age / p.life;
      if (progress >= 1 || snap.state === 'privacy' || (p.kind === 'sleep' && snap.state !== 'sleep')
          || (p.kind === 'note' && pair < 0)
          || ((p.kind === 'violet' || p.kind === 'silver') && (pair < 0 || snap.musicMode !== 'taeyeon'))
          || (p.kind === 'anger' && snap.moodOverride !== 'grumpy')
          || ((p.kind === 'heart' || p.orbitAngle !== null) &&
            (snap.moodOverride === 'grumpy' || snap.moodOverride === 'sad' || snap.moodOverride === 'broken-heart'))) {
        p.sprite.visible = false;
        continue;
      }
      p.sprite.material.opacity = .9 * Math.min(1, progress * 9, (1 - progress) * 2.6);
      p.sprite.scale.setScalar(p.size * (.85 + progress * .32));
      if (p.orbitAngle !== null) {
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
    this.group.clear();
  }
}
