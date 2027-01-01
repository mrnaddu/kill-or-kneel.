import * as THREE from 'three';
import { mistTexture } from './post';
import { rand } from '../core/maths';

const N = 900;
const MOTES = 220;
const FLAKES = 1500;

/** Soft airborne particles in one draw: torch embers and smoke, dust from feet and falls, puddle splashes. */
export class Particles {
  private readonly pos = new Float32Array(N * 3);
  private readonly vel = new Float32Array(N * 3);
  private readonly tint = new Float32Array(N * 4);
  /** Size now; glow (1 adds light, 0 covers). */
  private readonly look = new Float32Array(N * 2);
  /** Age, lifetime, size at birth, size at death, opacity, buoyancy, drag. */
  private readonly sim = new Float32Array(N * 7);
  private readonly geo = new THREE.BufferGeometry();
  private readonly motes: THREE.Points;
  /** Falling snow. */
  readonly flakes: THREE.Points;
  /** Colour of whatever feet and falls throw up. */
  dustTint: readonly number[] = [0.29, 0.225, 0.15];
  private readonly view = { value: 1 };
  private readonly time = { value: 0 };
  private next = 0;
  private due = 0;

  constructor(scene: THREE.Scene, private readonly fires: THREE.Vector3[]) {
    for (const [name, data, n] of [['position', this.pos, 3], ['tint', this.tint, 4], ['look', this.look, 2]] as const) {
      this.geo.setAttribute(name, new THREE.BufferAttribute(data, n).setUsage(THREE.DynamicDrawUsage));
    }
    const puff = mistTexture();
    const material = (vertex: string) => new THREE.ShaderMaterial({
      uniforms: { view: this.view, time: this.time, tPuff: { value: puff } },
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `uniform float view, time; varying vec4 vTint; varying float vGlow; varying vec3 vPuff; ${vertex}`,
      fragmentShader: `uniform sampler2D tPuff; varying vec4 vTint; varying float vGlow; varying vec3 vPuff;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0, a = vTint.a * smoothstep(1.0, vGlow > 0.5 ? 0.0 : 0.15, r);
          // Smoke and dust are torn and uneven, no two puffs alike, and thin out into wisps.
          if (vPuff.z > 0.0) a *= mix(1.0, 1.7 * smoothstep(0.3, 0.8, texture2D(tPuff, vPuff.xy + gl_PointCoord * 0.42).r + 0.35 * (1.0 - r)), vPuff.z);
          if (a < 0.003) discard;
          gl_FragColor = vec4(vTint.rgb * a, a * (1.0 - vGlow));
        }`,
    });
    const points = new THREE.Points(this.geo, material(`attribute vec4 tint; attribute vec2 look;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * p;
        gl_PointSize = look.x * view / max(0.1, -p.z);
        vTint = tint; vGlow = look.y;
        vPuff = vec3(fract(float(gl_VertexID) * vec2(0.3819, 0.7237)) + time * 0.02, smoothstep(0.05, 0.12, look.x) * (1.0 - look.y));
        vTint.a *= smoothstep(0.25, 1.0, -p.z); // never a big blur across the lens
      }`));
    points.frustumCulled = false;
    points.renderOrder = 5;
    scene.add(points);

    // Dust hanging in the air: a small box of it that wraps round wherever the camera goes.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: MOTES * 3 }, () => Math.random() * 9), 3));
    this.motes = new THREE.Points(g, material(`
      void main() {
        vec3 drift = position + vec3(time * 0.12 + sin(time * 0.4 + position.y * 3.0) * 0.2, sin(time * 0.3 + position.x * 5.0) * 0.15, time * 0.05);
        vec3 w = cameraPosition + mod(drift - cameraPosition, 9.0) - 4.5;
        vec4 p = viewMatrix * vec4(w, 1.0);
        gl_Position = projectionMatrix * p;
        gl_PointSize = 0.012 * view / max(0.1, -p.z);
        vTint = vec4(0.9, 0.82, 0.68, 0.34 * smoothstep(0.4, 1.2, -p.z) * smoothstep(4.5, 2.5, -p.z) * smoothstep(0.0, 0.2, w.y));
        vGlow = 0.0; vPuff = vec3(0.0);
      }`));
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 5;
    scene.add(this.motes);

    // Snow the same way: a bigger box of it, every flake falling and swaying at its own pace, none under a roof.
    const f = new THREE.BufferGeometry();
    f.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: FLAKES * 3 }, () => Math.random() * 16), 3));
    this.flakes = new THREE.Points(f, material(`
      void main() {
        float own = fract(position.x * 7.31 + position.z * 3.17);
        vec3 drift = position + vec3(time * 0.5 + sin(time * (0.6 + own) + position.y * 3.0) * 0.3, -time * (0.8 + own * 0.7), time * 0.2 + sin(time * 0.8 + position.x * 5.0) * 0.25);
        vec3 w = cameraPosition + mod(drift - cameraPosition, 16.0) - 8.0;
        vec4 p = viewMatrix * vec4(w, 1.0);
        gl_Position = projectionMatrix * p;
        gl_PointSize = (0.014 + 0.018 * own) * view / max(0.1, -p.z);
        float roofed = step(abs(w.x), 4.4) * step(11.5, abs(w.z)) * step(w.y, 4.0);
        vTint = vec4(0.86, 0.89, 0.93, 0.85 * (1.0 - roofed) * smoothstep(0.5, 1.4, -p.z) * smoothstep(8.0, 5.5, -p.z) * smoothstep(0.0, 0.1, w.y));
        vGlow = 0.0; vPuff = vec3(0.0);
      }`));
    this.flakes.frustumCulled = false;
    this.flakes.renderOrder = 5;
    this.flakes.visible = false;
    scene.add(this.flakes);
  }

  /** Pixels covered by one metre at one metre away. */
  setView(heightPx: number, fov: number) {
    this.view.value = heightPx / (2 * Math.tan((fov * Math.PI) / 360));
  }

  clear() {
    this.sim.fill(0);
    this.tint.fill(0);
    this.look.fill(0);
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, rgb: readonly number[], a: number, glow: number, lift: number, drag: number) {
    const i = this.next;
    this.next = (i + 1) % N;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.tint.set([rgb[0], rgb[1], rgb[2], 0], i * 4);
    this.look.set([s0, glow], i * 2);
    this.sim.set([0, life, s0, s1, a, lift, drag], i * 7);
  }

  /** Dust thrown up from dry ground. */
  dust(x: number, z: number, amount: number, y = 0.03) {
    const n = Math.round(3 + amount * 9);
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), v = rand(0.15, 0.9) * (0.5 + amount);
      this.spawn(x + Math.cos(a) * 0.05, y, z + Math.sin(a) * 0.05, Math.cos(a) * v, rand(0.1, 0.55) * (0.5 + amount), Math.sin(a) * v,
        rand(0.6, 1.5), rand(0.06, 0.12), rand(0.28, 0.6), this.dustTint, rand(0.1, 0.2) * (0.6 + 0.5 * amount), 0, 0.05, 2.8);
    }
  }

  /** Muddy droplets when something lands in a puddle. */
  splash(x: number, z: number, amount: number) {
    const n = Math.round(7 + amount * 16);
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), v = rand(0.3, 1.5) * (0.6 + amount * 0.6);
      this.spawn(x + Math.cos(a) * 0.07, 0.02, z + Math.sin(a) * 0.07, Math.cos(a) * v, rand(0.8, 2.3) * (0.6 + amount * 0.5), Math.sin(a) * v,
        rand(0.25, 0.5), rand(0.012, 0.03), 0.008, [0.4, 0.38, 0.34], 0.8, 0, -9.8, 0.3);
    }
  }

  update(dt: number) {
    this.time.value += dt;
    this.due += dt * 22;
    while (this.due >= 1 && this.fires.length) {
      this.due -= 1;
      const f = this.fires[Math.floor(Math.random() * this.fires.length)];
      const x = f.x + rand(-0.12, 0.12), z = f.z + rand(-0.12, 0.12);
      if (Math.random() < 0.62) {
        this.spawn(x, f.y, z, rand(-0.2, 0.2), rand(0.5, 1.4), rand(-0.2, 0.2), rand(0.9, 2.6), rand(0.018, 0.04), 0.008, [5, rand(1.3, 2.3), 0.35], 1, 1, 0.5, 0.6);
      } else {
        this.spawn(x, f.y + 0.2, z, rand(-0.1, 0.1), rand(0.5, 0.8), rand(-0.1, 0.1), rand(2.5, 4), 0.25, rand(1, 1.5), [0.13, 0.125, 0.12], rand(0.07, 0.13), 0, 0.12, 0.4);
      }
    }
    const { pos, vel, sim, tint, look } = this;
    for (let i = 0; i < N; i++) {
      const s = i * 7, life = sim[s + 1];
      if (!life) continue;
      const age = (sim[s] += dt) / life;
      if (age >= 1) {
        sim[s + 1] = 0;
        tint[i * 4 + 3] = look[i * 2] = 0;
        continue;
      }
      const o = i * 3, keep = Math.exp(-sim[s + 6] * dt), glow = look[i * 2 + 1];
      const gust = glow || sim[s + 5] > 0.1 ? 0.5 * dt : 0.12 * dt;
      vel[o] = vel[o] * keep + (glow ? rand(-3, 3) * dt : 0) + gust;
      vel[o + 1] = vel[o + 1] * keep + sim[s + 5] * dt;
      vel[o + 2] = vel[o + 2] * keep + (glow ? rand(-3, 3) * dt : 0);
      for (let k = 0; k < 3; k++) pos[o + k] += vel[o + k] * dt;
      if (pos[o + 1] < 0.01) pos[o + 1] = 0.01;
      look[i * 2] = sim[s + 2] + (sim[s + 3] - sim[s + 2]) * Math.sqrt(age);
      tint[i * 4 + 3] = sim[s + 4] * Math.min(1, age * 10) * (1 - age) * (glow ? 0.7 + Math.random() * 0.6 : 1);
    }
    for (const n of ['position', 'tint', 'look']) this.geo.attributes[n].needsUpdate = true;
  }
}
