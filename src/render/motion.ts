import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { Being } from '../game/being';

const MAX = 12;
/** How long the "shutter" stays open, seconds. The same however fast the game is running. */
const SHUTTER = 0.0095;

interface Seen { a: THREE.Vector3; b: THREE.Vector3; frame: number }

/**
 * Motion blur. Weapons and limbs smear along the path they have just swept, and the background smears when the
 * view turns. Nobody's body does, so what you are fighting stays clear. Works out a small map of what is moving
 * where; the output pass then does the smearing while it puts the picture together (see post.ts).
 */
export class MotionBlur {
  /** Movement across the screen in red and green, distance from the camera in blue, 1 in alpha where something moves. */
  readonly trail = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  readonly trailOn = { value: 0 };
  /** From this frame's screen to the last one's; `turnOn` is how much of that movement to show. */
  readonly toLast = { value: new THREE.Matrix4() };
  readonly turnOn = { value: 0 };
  enabled = true;
  private readonly seen = new WeakMap<object, Seen>();
  private frame = 0;
  private readonly body = new WeakMap<Being, THREE.Vector3>();
  private readonly lastView = new THREE.Matrix4();
  private readonly lastEye = new THREE.Vector3();
  private readonly lastTurn = new THREE.Quaternion();
  private fresh = true;
  private readonly now = Array.from({ length: MAX }, () => new THREE.Vector4());
  private readonly gone = Array.from({ length: MAX }, () => new THREE.Vector4());
  /** Distance and thickness at either end. */
  private readonly depth = Array.from({ length: MAX }, () => new THREE.Vector4());
  private readonly count = { value: 0 };
  private readonly aspect = { value: 1 };
  private readonly quad: FullScreenQuad;
  private readonly p = [0, 1, 2, 3].map(() => new THREE.Vector3());
  private readonly eye = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly moved = new THREE.Vector3();
  private readonly view = new THREE.Matrix4();

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { now: { value: this.now }, gone: { value: this.gone }, depth: { value: this.depth }, count: this.count, aspect: this.aspect },
      depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: /* glsl */`
        uniform vec4 now[${MAX}], gone[${MAX}], depth[${MAX}]; uniform int count; uniform float aspect;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv * 2.0 - 1.0) * vec2(aspect, 1.0);
          float best = 0.03; // reach a little past the edge, so the smear is never cut off
          gl_FragColor = vec4(0.0);
          for (int i = 0; i < count; i++) {
            for (int j = 0; j < 4; j++) {
              vec4 s = mix(now[i], gone[i], float(j) / 3.0);
              vec2 along = s.zw - s.xy;
              float k = clamp(dot(p - s.xy, along) / max(dot(along, along), 1e-6), 0.0, 1.0);
              float d = distance(p, s.xy + along * k) - mix(depth[i].z, depth[i].w, k);
              if (d >= best) continue;
              best = d;
              gl_FragColor = vec4(mix(now[i].xy - gone[i].xy, now[i].zw - gone[i].zw, k) / vec2(aspect, 1.0) * 0.5, mix(depth[i].x, depth[i].y, k), 1.0);
            }
          }
        }`,
    }));
  }

  setSize(w: number, h: number) {
    this.trail.setSize(Math.max(1, Math.ceil(w / 6)), Math.max(1, Math.ceil(h / 6)));
  }

  /** The view has jumped: the next frame has nothing to do with the last. */
  cut() { this.fresh = true; }

  update(renderer: THREE.WebGLRenderer, fighters: readonly Being[], dt: number) {
    const cam = this.camera;
    this.trailOn.value = this.turnOn.value = this.count.value = 0;
    if (!this.enabled) {
      this.fresh = true;
      return;
    }
    this.frame++;
    cam.updateMatrixWorld();
    cam.matrixWorld.decompose(this.eye, this.turn, this.moved);
    this.view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const open = Math.min(0.9, SHUTTER / Math.max(dt, 0.004));
    // A cut to another shot is not a movement.
    if (!this.fresh && this.eye.distanceTo(this.lastEye) < 0.5 && this.turn.angleTo(this.lastTurn) < 0.4) {
      this.toLast.value.copy(this.view).invert().premultiply(this.lastView);
      if (this.turn.angleTo(this.lastTurn) > 0.002 || this.eye.distanceTo(this.lastEye) > 0.01) this.turnOn.value = open * 0.8;
    }
    this.fresh = false;
    this.lastView.copy(this.view);
    this.lastEye.copy(this.eye);
    this.lastTurn.copy(this.turn);

    const [a, b, a0, b0] = this.p, aspect = this.aspect.value = cam.aspect, tall = cam.projectionMatrix.elements[5];
    for (const f of fighters) {
      // Only movement about their own body: the camera keeps pace with someone running.
      const at = f.parts.pelvis.group.position, was = this.body.get(f);
      this.moved.set(0, 0, 0);
      if (was) {
        this.moved.subVectors(at, was);
        was.copy(at);
      } else this.body.set(f, at.clone());
      f.trace((key, from, to, thick, thickEnd) => {
        let s = this.seen.get(key);
        if (!s) this.seen.set(key, (s = { a: from.clone(), b: to.clone(), frame: -1 }));
        a0.copy(s.a).add(this.moved);
        b0.copy(s.b).add(this.moved);
        const known = s.frame === this.frame - 1 && a0.distanceTo(from) < 0.8 && b0.distanceTo(to) < 1.2;
        s.a.copy(from);
        s.b.copy(to);
        s.frame = this.frame;
        const i = this.count.value;
        if (!known || i >= MAX) return;
        a0.lerpVectors(from, a0, open);
        b0.lerpVectors(to, b0, open);
        a.copy(from);
        b.copy(to);
        for (const v of this.p) {
          v.applyMatrix4(cam.matrixWorldInverse);
          if (v.z > -0.25) return; // at or behind the lens
        }
        const za = -a.z, zb = -b.z;
        for (const v of this.p) v.applyMatrix4(cam.projectionMatrix);
        // Too little to see.
        if (Math.max(Math.hypot((a.x - a0.x) * aspect, a.y - a0.y), Math.hypot((b.x - b0.x) * aspect, b.y - b0.y)) < 0.006) return;
        this.now[i].set(a.x * aspect, a.y, b.x * aspect, b.y);
        this.gone[i].set(a0.x * aspect, a0.y, b0.x * aspect, b0.y);
        this.depth[i].set(za, zb, (thick * tall) / za, (thickEnd * tall) / zb);
        this.count.value++;
      });
    }
    if (!this.count.value) return;
    this.trailOn.value = 1;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.trail);
    this.quad.render(renderer);
    renderer.setRenderTarget(before);
  }
}
