import * as THREE from 'three';

/** Horizontal decal. Only scalar uniforms change as the timer advances. */
export class FocusBase {
  private readonly uniforms = { fraction: { value: 0 }, opacity: { value: .9 } };
  readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 1.85),
    new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, toneMapped: false,
      vertexShader: `
        varying vec2 point;
        void main() {
          point = vec2(uv.x - .5, .5 - uv.y) * 2.;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec2 point;
        uniform float fraction, opacity;
        void main() {
          float radius = length(point);
          float aa = max(.001, fwidth(radius) * .5);
          float edge = abs(radius - .766);
          float track = 1. - smoothstep(.01 - aa, .01 + aa, edge);
          // Start at the front of the desk and sweep clockwise.
          float angle = fraction * 6.2831853;
          vec2 end = vec2(-sin(angle), cos(angle)) * .766;
          float cap = min(distance(point, end), distance(point, vec2(0., .766)));
          float turn = mod(atan(-point.x, point.y) + 6.2831853, 6.2831853);
          float arc = turn <= angle ? edge : cap;
          float gold = fraction > 0. ? 1. - smoothstep(.016 - aa, .016 + aa, arc) : 0.;
          float glow = (.73 - .28 * radius) * (1. - smoothstep(.7, 1., radius));
          vec3 color = mix(vec3(254.,243.,199.), vec3(234.,216.,190.), track);
          vec3 amber = mix(vec3(251.,191.,36.), vec3(245.,158.,11.), .5 + .65 * point.x);
          gl_FragColor = vec4(mix(color, amber, gold) / 255., opacity * max(glow, max(track, gold)));
        }`,
    }));

  constructor() {
    this.mesh.rotation.x = -Math.PI / 2;
  }

  update(slot: THREE.Group, fraction: number, paused: boolean) {
    this.mesh.position.copy(slot.position);
    this.mesh.position.y += .01;
    this.mesh.scale.copy(slot.scale);
    this.uniforms.opacity.value = paused ? .44 : .9;
    this.uniforms.fraction.value = fraction;
  }
}
