import * as THREE from 'three';
import type { Being } from '../game/being';
import type { Fighter } from '../fighter/fighter';
import { rand } from '../core/maths';
import { randomUnit } from '../core/util';

const BLOOD = 1;
const SPARK = 2;

interface Emitter { from: (out: THREE.Vector3, dir: THREE.Vector3) => THREE.Vector3; time: number; full: number; rate: number; acc: number }

/** What a ragged splat lets through of the ground's colour: a dark middle, a thinner rim, fingers and stray drops. */
function splatMap() {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, S, S);
  g.translate(S / 2, S / 2);
  const blot = (x: number, y: number, r: number, rough: number) => {
    const p = [rand(0, 6), rand(0, 6), rand(0, 6)];
    g.beginPath();
    for (let i = 0; i <= 60; i++) {
      const a = (i / 60) * Math.PI * 2, k = r * (1 + rough * (Math.sin(a * 3 + p[0]) * 0.5 + Math.sin(a * 5 + p[1]) * 0.35 + Math.sin(a * 11 + p[2]) * 0.18));
      g.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
    }
    g.fill();
  };
  g.filter = 'blur(1px)';
  g.fillStyle = '#b4685a';
  blot(0, 0, 33, 0.34);
  g.fillStyle = '#8a3a31';
  blot(1, 1, 28, 0.34);
  g.filter = 'blur(3px)';
  g.fillStyle = '#662019';
  blot(-1, 2, 20, 0.4);
  g.filter = 'none';
  g.fillStyle = '#96463b';
  for (let i = 0; i < 26; i++) {
    const a = rand(0, Math.PI * 2), d = rand(30, 58);
    blot(Math.cos(a) * d, Math.sin(a) * d, rand(0.8, 4.2) * (1.25 - d / 70), 0.15);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Blood, sparks and ground stains, all on two instanced meshes. */
export class Fx {
  private readonly N = 1400;
  private readonly DN = 700;
  private readonly mesh: THREE.InstancedMesh;
  private readonly decals: THREE.InstancedMesh;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly size: Float32Array;
  private readonly kind: Uint8Array;
  private next = 0;
  private dnext = 0;
  private alive = 0;
  private emitters: Emitter[] = [];
  /** Blood spreading under the dead. */
  private pools: { fighter: Being; i: number; t: number; turn: number; size: number }[] = [];
  private readonly col = new THREE.Color();
  private readonly v = new THREE.Vector3();
  private readonly d = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(this.N * 3);
    this.vel = new Float32Array(this.N * 3);
    this.life = new Float32Array(this.N);
    this.size = new Float32Array(this.N);
    this.kind = new Uint8Array(this.N);

    this.mesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 7, 5),
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      this.N,
    );
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.N; i++) this.mesh.setColorAt(i, this.col.set(0x7a0000));
    (this.mesh.instanceMatrix.array as Float32Array).fill(0);
    scene.add(this.mesh);

    this.decals = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2),
      // It soaks in: the ground shows through, stained and darker the more has fallen there.
      new THREE.MeshBasicMaterial({
        map: splatMap(),
        blending: THREE.CustomBlending,
        blendSrc: THREE.ZeroFactor,
        blendDst: THREE.SrcColorFactor,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      this.DN,
    );
    this.decals.frustumCulled = false;
    this.decals.renderOrder = 3; // on top of the ground
    (this.decals.instanceMatrix.array as Float32Array).fill(0);
    scene.add(this.decals);
  }

  clear() {
    this.kind.fill(0);
    this.alive = 0;
    this.emitters = [];
    this.pools = [];
    (this.mesh.instanceMatrix.array as Float32Array).fill(0);
    (this.decals.instanceMatrix.array as Float32Array).fill(0);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.decals.instanceMatrix.needsUpdate = true;
  }

  private spawn(kind: number, p: THREE.Vector3, v: THREE.Vector3, size: number, life: number, color: number) {
    const i = this.next;
    this.next = (this.next + 1) % this.N;
    if (!this.kind[i]) this.alive++;
    this.kind[i] = kind;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.size[i] = size;
    this.life[i] = life;
    this.mesh.setColorAt(i, this.col.set(color));
    this.mesh.instanceColor!.needsUpdate = true;
  }

  blood(p: THREE.Vector3, dir: THREE.Vector3, amount: number) {
    const n = Math.min(120, Math.round(amount * 1.6));
    for (let i = 0; i < n; i++) {
      randomUnit(this.v).multiplyScalar(rand(0.3, 1.6)).addScaledVector(dir, rand(0.8, 3.8));
      this.v.y += rand(0.4, 2.2);
      this.spawn(BLOOD, p, this.v, 0.0026 + 0.0085 * Math.random() ** 3, 3, Math.random() < 0.5 ? 0x3c0202 : 0x560505);
    }
  }

  sparks(p: THREE.Vector3, n: number) {
    for (let i = 0; i < n; i++) {
      randomUnit(this.v).multiplyScalar(rand(2, 6.5));
      this.v.y += 1.2;
      this.spawn(SPARK, p, this.v, rand(0.005, 0.011), rand(0.18, 0.45), Math.random() < 0.6 ? 0xffd27a : 0xff9a3a);
    }
  }

  /** Spurting from a severed neck. */
  fountain(fighter: Fighter, seconds: number) {
    this.emitters.push({ from: (out, dir) => fighter.neckPoint(out, dir), time: seconds, full: seconds, rate: 90, acc: 0 });
  }

  /** Spurting from the stump of an arm or leg. */
  spurt(fighter: Fighter, arm: boolean, i: number, seconds: number) {
    this.emitters.push({ from: (out, dir) => fighter.stumpPoint(arm, i, out, dir), time: seconds, full: seconds, rate: 75, acc: 0 });
  }

  private stain(x: number, z: number, r: number) {
    const i = this.dnext;
    this.dnext = (this.dnext + 1) % this.DN;
    this.place(i, x, z, r, rand(0, Math.PI * 2), rand(0.65, 1));
    return i;
  }

  private place(i: number, x: number, z: number, r: number, turn: number, squash: number) {
    const a = this.decals.instanceMatrix.array as Float32Array, o = i * 16, c = Math.cos(turn) * r, s = Math.sin(turn) * r;
    a.set([c, 0, -s, 0, 0, 1, 0, 0, s * squash, 0, c * squash, 0, x, 0.004 + (i % 40) * 0.0003, z, 1], o);
    this.decals.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, fighters: Being[]) {
    // Emitters and drips.
    for (const e of this.emitters) {
      e.time -= dt;
      // With each heartbeat, weaker every time.
      const beat = 0.25 + 1.5 * Math.max(0, Math.sin(e.time * 9)) ** 2, left = 0.15 + 0.85 * Math.max(0, e.time / e.full);
      e.acc += e.rate * dt * beat * left;
      const p = e.from(this.v, this.d);
      while (e.acc >= 1) {
        e.acc -= 1;
        const sp = randomUnit(new THREE.Vector3()).multiplyScalar(0.6).addScaledVector(this.d, rand(1, 3.2) * (0.4 + 0.6 * left) * Math.min(1, 0.4 + beat * 0.5));
        this.spawn(BLOOD, p, sp, rand(0.0035, 0.009), 3, 0x4a0303);
      }
    }
    this.emitters = this.emitters.filter((e) => e.time > 0);
    for (const f of fighters) {
      if (f.bleed > 0.25 && Math.random() < f.bleed * 2.5 * dt) {
        f.torsoPos(this.v);
        this.v.x += rand(-0.1, 0.1);
        this.v.y += rand(-0.25, 0.1);
        this.v.z += rand(-0.1, 0.1);
        this.spawn(BLOOD, this.v, this.d.set(rand(-0.2, 0.2), 0, rand(-0.2, 0.2)), rand(0.004, 0.007), 3, 0x400202);
      }
    }

    for (const f of fighters) {
      if (!f.beast && f.weaponWet > 0.05 && Math.random() < f.weaponWet * 7 * dt) { // off the end of the weapon
        f.weaponTip(this.v);
        this.spawn(BLOOD, this.v, this.d.set(0, -0.1, 0), rand(0.003, 0.006), 3, 0x400202);
      }
      if (f.dead && f.torsoPos(this.v).y < 0.4 && !this.pools.some((p) => p.fighter === f)) {
        const i = this.dnext;
        this.dnext = (this.dnext + 1) % this.DN;
        this.pools.push({ fighter: f, i, t: 0, turn: rand(0, 6), size: rand(0.5, 0.75) });
      }
    }
    for (const p of this.pools) {
      if (p.t > 14) continue;
      p.t += dt;
      p.fighter.torsoPos(this.v);
      this.place(p.i, this.v.x, this.v.z, 0.05 + p.size * (1 - Math.exp(-p.t / 5)), p.turn, 0.85);
      this.decals.instanceMatrix.needsUpdate = true;
    }

    this.mesh.visible = this.alive > 0;
    if (this.alive === 0) return;
    const m = this.mesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < this.N; i++) {
      const k = this.kind[i];
      if (!k) continue;
      const o = i * 3;
      this.life[i] -= dt;
      this.vel[o + 1] -= (k === BLOOD ? 9.8 : 5) * dt;
      if (k === SPARK) {
        const damp = 1 - 2.5 * dt;
        this.vel[o] *= damp; this.vel[o + 1] *= damp; this.vel[o + 2] *= damp;
      }
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      let dead = this.life[i] <= 0;
      if (this.pos[o + 1] <= 0.004) {
        if (k === BLOOD) this.stain(this.pos[o], this.pos[o + 2], this.size[i] * (2.2 + 13 * Math.random() ** 2));
        dead = true;
      }
      const mo = i * 16;
      if (dead) {
        this.kind[i] = 0;
        this.alive--;
        m.fill(0, mo, mo + 16);
        continue;
      }
      const s = this.size[i] * (k === SPARK ? Math.min(1, this.life[i] * 4) : 1);
      // Drops and sparks draw out along their path.
      const vx = this.vel[o], vy = this.vel[o + 1], vz = this.vel[o + 2], speed = Math.hypot(vx, vy, vz) || 1;
      const y = this.v.set(vx / speed, vy / speed, vz / speed), x = this.d.set(-y.z, 0, y.x);
      if (x.lengthSq() < 1e-4) x.set(1, 0, 0);
      x.normalize();
      const long = s * (1 + Math.min(speed * (k === SPARK ? 0.9 : 0.35), k === SPARK ? 5 : 2)), w = k === SPARK ? s * 0.6 : s * 0.55;
      m[mo] = x.x * w; m[mo + 1] = x.y * w; m[mo + 2] = x.z * w; m[mo + 3] = 0;
      m[mo + 4] = y.x * long; m[mo + 5] = y.y * long; m[mo + 6] = y.z * long; m[mo + 7] = 0;
      m[mo + 8] = (x.y * y.z - x.z * y.y) * w; m[mo + 9] = (x.z * y.x - x.x * y.z) * w; m[mo + 10] = (x.x * y.y - x.y * y.x) * w; m[mo + 11] = 0;
      m[mo + 12] = this.pos[o]; m[mo + 13] = this.pos[o + 1]; m[mo + 14] = this.pos[o + 2]; m[mo + 15] = 1;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
