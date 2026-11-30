import type { PetStateSnapshot } from '../../state/petStateMachine';

type Kind = 'heart' | 'sparkle' | 'sleep' | 'key' | 'anger';

interface Particle25D {
  active: boolean;
  kind: Kind;
  x: number;
  y: number;
  age: number;
  life: number;
  size: number;
  drift: number;
  orbitAngle: number | null;
}

export class ParticleFx25D {
  private readonly pool: Particle25D[] = Array.from({ length: 18 }, () => ({
    active: false,
    kind: 'heart',
    x: 0,
    y: 0,
    age: 0,
    life: 1,
    size: 16,
    drift: 0,
    orbitAngle: null,
  }));

  private state: PetStateSnapshot['state'] = 'idle';
  private cooldown = 0;
  private keyCooldown = 0;
  private pendingKey?: { x: number; y: number };

  keyDown(x: number, y: number): void {
    this.pendingKey = { x, y };
  }

  hasActiveParticles(): boolean {
    return this.pendingKey !== undefined || this.pool.some((p) => p.active);
  }

  private spawn(
    kind: Kind,
    x: number,
    y: number,
    life: number,
    size: number,
    orbitAngle: number | null = null,
  ): void {
    const p =
      this.pool.find((entry) => !entry.active) ??
      (kind === 'anger' || orbitAngle !== null
        ? this.pool.find((entry) => entry.kind !== 'anger' && entry.orbitAngle === null)
        : undefined);
    if (!p) return;
    Object.assign(p, {
      active: true,
      kind,
      x,
      y,
      age: 0,
      life,
      size,
      orbitAngle,
      drift: (Math.random() - 0.5) * 32,
    });
  }

  step(
    dt: number,
    snap: PetStateSnapshot,
    crownX: number,
    crownY: number,
    scalePx: number,
  ): void {
    if (snap.state !== this.state) {
      this.state = snap.state;
      this.cooldown = 0;
    }
    this.cooldown -= dt;
    this.keyCooldown -= dt;

    if (snap.justTriggeredSurprised) {
      for (let i = 0; i < 6; i++) {
        this.spawn('sparkle', crownX, crownY - scalePx * 0.14, 0.95, scalePx * 0.22, (i * Math.PI) / 3);
      }
    }
    if (snap.justTriggeredGrumpy) {
      this.spawn('anger', crownX + scalePx * 0.32, crownY - scalePx * 0.14, 1.35, scalePx * 0.34);
    }
    if (this.cooldown <= 0 && snap.state === 'petting') {
      const ox = (Math.random() - 0.5) * scalePx * 0.65;
      this.spawn('heart', crownX + ox, crownY + scalePx * 0.04, 1.15, scalePx * 0.22);
      this.spawn('sparkle', crownX - ox, crownY - scalePx * 0.05, 0.8, scalePx * 0.18);
      this.cooldown = 0.32;
    }
    if (this.cooldown <= 0 && snap.state === 'sleep') {
      this.spawn('sleep', crownX + scalePx * 0.26, crownY + scalePx * 0.02, 1.9, scalePx * 0.28);
      this.cooldown = 0.9;
    }
    if (this.pendingKey && snap.state === 'typing' && this.keyCooldown <= 0) {
      this.spawn('key', this.pendingKey.x - snap.activeSide * scalePx * 0.06, this.pendingKey.y - scalePx * 0.14, 0.38, scalePx * 0.17);
      this.keyCooldown = 0.075;
    }
    this.pendingKey = undefined;

    for (const p of this.pool) {
      if (!p.active) continue;
      p.age += dt;
      const progress = p.age / p.life;
      if (
        progress >= 1 ||
        snap.state === 'privacy' ||
        (p.kind === 'sleep' && snap.state !== 'sleep') ||
        ((p.kind === 'heart' || p.orbitAngle !== null) && snap.moodOverride === 'grumpy')
      ) {
        p.active = false;
        continue;
      }
      if (p.orbitAngle !== null) {
        const angle = p.orbitAngle + progress * 4;
        const radius = scalePx * (0.18 + progress * 0.52);
        p.x = crownX + Math.cos(angle) * radius;
        p.y = crownY - scalePx * 0.18 - Math.sin(angle) * radius * 0.55 - progress * scalePx * 0.26;
      } else {
        p.x += p.drift * dt;
        p.y -= (p.kind === 'sleep' || p.kind === 'anger' ? 24 : 38) * dt;
      }
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const p of this.pool) {
      if (!p.active) continue;
      const progress = p.age / p.life;
      const alpha = 0.92 * Math.min(1, progress * 9, (1 - progress) * 2.6);
      const r = p.size * (0.85 + progress * 0.32) * 0.5;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

      if (p.kind === 'heart') {
        ctx.fillStyle = '#f59ab7';
        ctx.beginPath();
        ctx.moveTo(0, r * 0.85);
        ctx.bezierCurveTo(-r * 0.25, r * 0.55, -r * 1.18, r * 0.04, -r * 0.9, -r * 0.45);
        ctx.bezierCurveTo(-r * 0.68, -r * 0.9, -r * 0.22, -r * 0.84, 0, -r * 0.42);
        ctx.bezierCurveTo(r * 0.22, -r * 0.84, r * 0.68, -r * 0.9, r * 0.9, -r * 0.45);
        ctx.bezierCurveTo(r * 1.18, r * 0.04, r * 0.25, r * 0.55, 0, r * 0.85);
        ctx.fill();
      } else if (p.kind === 'anger') {
        ctx.lineCap = 'round';
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.moveTo(-r * 0.85, -r * 0.32);
          ctx.quadraticCurveTo(-r * 0.24, -r * 0.28, -r * 0.32, -r * 0.85);
          ctx.strokeStyle = '#691524';
          ctx.lineWidth = Math.max(2, r * 0.36);
          ctx.stroke();
          ctx.strokeStyle = '#ff5361';
          ctx.lineWidth = Math.max(1.2, r * 0.2);
          ctx.stroke();
          ctx.rotate(Math.PI / 2);
        }
      } else if (p.kind === 'sleep') {
        ctx.fillStyle = '#9d90cf';
        ctx.font = `700 ${Math.max(10, Math.round(r * 1.5))}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Zzz', 0, 0);
      } else {
        ctx.fillStyle = p.kind === 'key' ? '#f1b66a' : '#c6a3e6';
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(r * 0.16, -r * 0.22, 0, -r);
          ctx.quadraticCurveTo(-r * 0.16, -r * 0.22, 0, 0);
          ctx.rotate(Math.PI / 2);
        }
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }
}
