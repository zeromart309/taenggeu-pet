import * as THREE from 'three';

/** A horizontal decal, kept outside the character bounds used for camera fitting. */
export class FocusBase {
  private readonly ctx = document.createElement('canvas').getContext('2d')!;
  private readonly map = new THREE.CanvasTexture(this.ctx.canvas);
  readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 1.85),
    new THREE.MeshBasicMaterial({ map: this.map, transparent: true, depthWrite: false, toneMapped: false }));
  private lastFraction = -1;

  constructor() {
    this.ctx.canvas.width = this.ctx.canvas.height = 512;
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.mesh.rotation.x = -Math.PI / 2;
  }

  update(slot: THREE.Group, fraction: number, paused: boolean) {
    this.mesh.position.copy(slot.position);
    this.mesh.position.y += .01;
    this.mesh.scale.copy(slot.scale);
    this.mesh.material.opacity = paused ? .44 : .9;

    if (fraction === this.lastFraction) return;
    this.lastFraction = fraction;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, 512, 512);
    const glow = ctx.createRadialGradient(256, 256, 0, 256, 256, 256);
    glow.addColorStop(0, '#fef3c7bb');
    glow.addColorStop(.7, '#fef3c788');
    glow.addColorStop(1, '#fef3c700');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 512, 512);
    ctx.beginPath();
    ctx.arc(256, 256, 196, 0, Math.PI * 2);
    ctx.strokeStyle = '#ead8be';
    ctx.lineWidth = 5;
    ctx.stroke();
    if (fraction > 0) {
      const gold = ctx.createLinearGradient(60, 256, 452, 256);
      gold.addColorStop(0, '#fbbf24');
      gold.addColorStop(1, '#f59e0b');
      ctx.save();
      ctx.beginPath();
      const start = Math.PI / 2;
      ctx.arc(256, 256, 196, start, start + fraction * Math.PI * 2);
      ctx.strokeStyle = gold;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.shadowBlur = 14;
      ctx.shadowColor = '#fbbf2499';
      ctx.stroke();
      ctx.restore();
    }
    this.map.needsUpdate = true;
  }
}
