import * as THREE from 'three';
import type { PetStateSnapshot } from '../../state/petStateMachine';

type Kind = 'heart' | 'sparkle' | 'sleep' | 'key';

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
  } else if (kind === 'sleep') {
    ctx.fillStyle = '#9d90cf';
    ctx.font = 'bold 34px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Zzz', 0, 0);
  } else {
    ctx.fillStyle = kind === 'key' ? '#f1b66a' : '#c6a3e6';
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
  };
  private readonly pool = Array.from({ length: 16 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false, toneMapped: false }));
    sprite.visible = false;
    this.group.add(sprite);
    return { sprite, kind: 'heart' as Kind, age: 0, life: 1, drift: 0, size: 0 };
  });
  private state: PetStateSnapshot['state'] = 'idle';
  private cooldown = 0;
  private keyCooldown = 0;
  private pendingKey?: THREE.Vector3;

  keyDown(target: THREE.Vector3): void {
    this.pendingKey = target;
  }

  private spawn(kind: Kind, x: number, y: number, z: number, life: number, size: number): void {
    const p = this.pool.find(({ sprite }) => !sprite.visible);
    if (!p) return;
    Object.assign(p, { kind, age: 0, life, size, drift: (Math.random() - 0.5) * .23 });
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
    this.cooldown -= dt;
    this.keyCooldown -= dt;
    if (this.cooldown <= 0 && snap.state === 'petting') {
      const x = crown.x + (Math.random() - .5) * .55;
      this.spawn('heart', x, crown.y - .03, crown.z + .21, 1.15, .18);
      this.spawn('sparkle', -x, crown.y + .06, crown.z + .24, .80, .14);
      this.cooldown = .32;
    }
    if (this.cooldown <= 0 && snap.state === 'sleep') {
      this.spawn('sleep', crown.x + .18, crown.y - .02, crown.z + .14, 1.9, .24);
      this.cooldown = .9;
    }
    if (this.pendingKey && snap.state === 'typing' && this.keyCooldown <= 0) {
      const { x, y, z } = this.pendingKey;
      this.spawn('key', x + snap.activeSide * .045, y + .10, z, .38, .14);
      this.keyCooldown = .075;
    }
    this.pendingKey = undefined;
    for (const p of this.pool) {
      if (!p.sprite.visible) continue;
      p.age += dt;
      const progress = p.age / p.life;
      if (progress >= 1 || (p.kind === 'key' && snap.state === 'privacy')) {
        p.sprite.visible = false;
        continue;
      }
      p.sprite.material.opacity = .9 * Math.min(1, progress * 9, (1 - progress) * 2.6);
      p.sprite.scale.setScalar(p.size * (.85 + progress * .32));
      p.sprite.position.x += p.drift * dt;
      p.sprite.position.y += (p.kind === 'sleep' ? .21 : .33) * dt;
    }
  }

  dispose(): void {
    for (const p of this.pool) p.sprite.material.dispose();
    for (const map of Object.values(this.textures)) map.dispose();
    this.group.clear();
  }
}
