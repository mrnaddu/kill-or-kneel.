import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * Ambient occlusion: skylight that cannot get into creases, under skirts and belts, between
 * limbs and round feet on the ground. Worked out from the depth buffer at half resolution,
 * smoothed, then applied by the output pass (see post.ts), so it needs no full-size pass of its own.
 */

/** How far away (metres) a surface can still block light. */
const RADIUS = 0.42;
const STRENGTH = 6.5;
/** Fades out over this range; beyond it everything is too small to matter. */
const FADE = [16, 26] as const;

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }';

const OCCLUSION = /* glsl */`
  uniform highp sampler2D tDepth;
  uniform vec2 size;      // of the full-size depth buffer
  uniform vec2 halfTan;   // tangent of half the field of view, x and y
  uniform vec2 nearFar;
  varying vec2 vUv;
  float distanceAt(ivec2 p) {
    float d = texelFetch(tDepth, clamp(p, ivec2(0), ivec2(size) - 1), 0).r;
    return nearFar.x * nearFar.y / (nearFar.y - d * (nearFar.y - nearFar.x));
  }
  vec3 pointAt(ivec2 p) {
    float z = distanceAt(p);
    return vec3(((vec2(p) + 0.5) / size * 2.0 - 1.0) * halfTan * z, -z);
  }
  void main() {
    ivec2 at = ivec2(vUv * size);
    vec3 c = pointAt(at);
    float z = -c.z;
    if (z > ${FADE[1].toFixed(1)}) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
    // Surface direction from the closer neighbour on each axis, so edges stay clean.
    vec3 r = pointAt(at + ivec2(1, 0)) - c, l = c - pointAt(at - ivec2(1, 0));
    vec3 u = pointAt(at + ivec2(0, 1)) - c, d = c - pointAt(at - ivec2(0, 1));
    vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
    float reach = min(${RADIUS} / (z * halfTan.y) * size.y * 0.5, size.y * 0.16);
    // A 4x4 pattern of spiral angles, which the blur then averages away exactly.
    ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
    float turn = float((cell.x * 4 + cell.y * 7 + (cell.x ^ cell.y) * 5) & 15) / 16.0;
    float sum = 0.0;
    for (int i = 0; i < SAMPLES; i++) {
      float k = (float(i) + 0.3 + 0.7 * turn) / float(SAMPLES);
      float a = 6.2832 * (turn + float(i) * 0.381966);
      vec3 v = pointAt(at + ivec2(vec2(cos(a), sin(a)) * k * reach)) - c;
      float vv = dot(v, v), f = max(0.0, 1.0 - vv / ${(RADIUS * RADIUS).toFixed(5)});
      // Leave out anything barely above the surface: that is only its own curve or facets.
      sum += f * f * max(0.0, (dot(v, n) - 0.003 * z) / sqrt(vv + 1e-4) - 0.14);
    }
    float ao = 0.12 + 0.88 * exp(-sum * ${STRENGTH.toFixed(2)} / float(SAMPLES)); // never fully black
    gl_FragColor = vec4(mix(ao, 1.0, smoothstep(${FADE[0].toFixed(1)}, ${FADE[1].toFixed(1)}, z)), z, 0.0, 1.0);
  }`;

const BLUR = /* glsl */`
  uniform sampler2D tAo;
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(tAo, 0) - 1;
    vec2 c = texelFetch(tAo, at, 0).rg;
    float sum = 0.0, all = 0.0;
    for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
      vec2 s = texelFetch(tAo, clamp(at + ivec2(x, y), ivec2(0), last), 0).rg;
      float w = max(1e-3, 1.0 - abs(s.g - c.g) / (0.03 * c.g + 0.02));
      sum += s.r * w;
      all += w;
    }
    gl_FragColor = vec4(sum / all, c.g, 0.0, 1.0);
  }`;

export class AmbientOcclusion extends Pass {
  private readonly raw = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
  });
  private readonly smooth = this.raw.clone();
  private readonly occlusion = new THREE.ShaderMaterial({
    defines: { SAMPLES: 12 },
    uniforms: { tDepth: { value: null }, size: { value: new THREE.Vector2() }, halfTan: { value: new THREE.Vector2() }, nearFar: { value: new THREE.Vector2() } },
    vertexShader: VERTEX, fragmentShader: OCCLUSION, depthTest: false, depthWrite: false,
  });
  private readonly blur = new THREE.ShaderMaterial({
    uniforms: { tAo: { value: this.raw.texture } },
    vertexShader: VERTEX, fragmentShader: BLUR, depthTest: false, depthWrite: false,
  });
  private readonly quad = new FullScreenQuad();
  readonly size = new THREE.Vector2(1, 1);
  /** Occlusion in red, distance in green. */
  readonly texture = this.smooth.texture;

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super();
    this.needsSwap = false;
  }

  setSamples(n: number) {
    if (this.occlusion.defines.SAMPLES === n) return;
    this.occlusion.defines.SAMPLES = n;
    this.occlusion.needsUpdate = true;
  }

  override setSize(w: number, h: number) {
    this.size.set(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
    this.raw.setSize(this.size.x, this.size.y);
    this.smooth.setSize(this.size.x, this.size.y);
  }

  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const u = this.occlusion.uniforms, cam = this.camera;
    u.tDepth.value = read.depthTexture;
    u.size.value.set(Math.floor(read.width), Math.floor(read.height));
    u.halfTan.value.set(1 / cam.projectionMatrix.elements[0], 1 / cam.projectionMatrix.elements[5]);
    u.nearFar.value.set(cam.near, cam.far);
    for (const [target, material] of [[this.raw, this.occlusion], [this.smooth, this.blur]] as const) {
      this.quad.material = material;
      renderer.setRenderTarget(target);
      this.quad.render(renderer);
    }
  }

  override dispose() {
    this.raw.dispose();
    this.smooth.dispose();
    this.occlusion.dispose();
    this.blur.dispose();
    this.quad.dispose();
  }
}
