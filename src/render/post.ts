import * as THREE from 'three';
import type { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import type { AmbientOcclusion } from './ao';
import type { MotionBlur } from './motion';
import { HAZE, SUN_DIR } from './sky';

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }';
const smallTarget = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
const effect = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, number> = {}) =>
  new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false });
/** Depth buffer to metres in front of the camera. */
const DISTANCE = /* glsl */`
  uniform highp sampler2D tDepth; uniform vec2 size, nearFar;
  float distanceAt(ivec2 p) {
    float d = texelFetch(tDepth, clamp(p, ivec2(0), ivec2(size) - 1), 0).r;
    return nearFar.x * nearFar.y / (nearFar.y - d * (nearFar.y - nearFar.x));
  }`;
const setSteps = (m: THREE.ShaderMaterial, n: number) => {
  if (m.defines.STEPS === n) return;
  m.defines.STEPS = n;
  m.needsUpdate = true;
};

/** Smoothly repeating noise for drifting mist, dust and smoke. */
export function mistTexture() {
  const s = 128, data = new Uint8Array(s * s);
  const lattice = (n: number) => Float32Array.from({ length: n * n }, () => Math.random());
  const layers = [4, 8, 16, 32].map((n, k) => ({ n, g: lattice(n), a: 0.5 ** (k + 1) }));
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    let v = 0;
    for (const { n, g, a } of layers) {
      const u = (x / s) * n, w = (y / s) * n, i = Math.floor(u), j = Math.floor(w);
      const e = (t: number) => t * t * (3 - 2 * t), fu = e(u - i), fw = e(w - j);
      const at = (p: number, q: number) => g[(p % n) + (q % n) * n];
      v += a * ((at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fw) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fw);
    }
    data[y * s + x] = Math.min(255, v * 272);
  }
  const t = new THREE.DataTexture(data, s, s, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * Volumetric fog. For every fourth pixel each way, walk from the eye to whatever is there and add up the
 * drifting ground mist on the way, asking the shadow map at each step whether sunlight reaches it: that
 * leaves dark shafts behind fighters and posts. Torches add their own glow to the air round them.
 */
export class VolumetricFog extends Pass {
  readonly result = smallTarget();
  readonly size = new THREE.Vector2(1, 1);
  /** This frame's depth buffer, its range and pixel size, for the output pass. */
  readonly depth: { value: THREE.Texture | null } = { value: null };
  readonly nearFar = { value: new THREE.Vector2() };
  readonly texel = { value: new THREE.Vector2() };
  private readonly raw = smallTarget();
  private readonly march: THREE.ShaderMaterial;
  private readonly blur: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();

  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly sun: THREE.DirectionalLight, fires: THREE.Vector3[], readonly indoor: { value: number }) {
    super();
    this.needsSwap = false;
    this.march = effect(/* glsl */`
      ${DISTANCE}
      uniform vec2 halfTan; uniform mat4 toWorld, toShadow; uniform vec3 sunDir, fires[FIRES]; uniform float time, hasShadow, indoor;
      uniform sampler2D tMist; uniform highp sampler2DShadow tShadow;
      varying vec2 vUv;
      void main() {
        float z = distanceAt(ivec2(vUv * size)), end = min(z, 40.0);
        vec3 ray = mat3(toWorld) * vec3((vUv * 2.0 - 1.0) * halfTan, -1.0), eye = toWorld[3].xyz;
        float stretch = length(ray);
        ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
        float jitter = (float((cell.x * 4 + cell.y * 7 + (cell.x ^ cell.y) * 5) & 15) + 0.5) / 16.0;
        float clear = 1.0, light = 0.0;
        for (int i = 0; i < STEPS; i++) {
          // Short steps close by, where detail shows; long ones far off.
          float k = (float(i) + jitter) / float(STEPS), span = end * 2.0 * k / float(STEPS) * stretch;
          vec3 p = eye + ray * end * k * k;
          float swirl = texture(tMist, p.xz * 0.05 + vec2(time * 0.012, p.y * 0.09)).r * texture(tMist, p.zx * 0.13 - vec2(time * 0.02, p.y * 0.12)).r * 4.0;
          float thick = 0.0035 + 0.05 * exp(-max(p.y, 0.0) * 1.7) * swirl * swirl * 0.75;
          thick += indoor * step(11.4, p.z) * 0.05 * swirl; // dust hanging in the pen shows up the light between its boards
          vec3 s = (toShadow * vec4(p, 1.0)).xyz;
          float open = 1.0;
          if (hasShadow > 0.5 && all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)))) open = texture(tShadow, vec3(s.xy, s.z - 0.0005));
          light += clear * thick * span * open;
          clear *= exp(-thick * span);
        }
        float c = dot(ray / stretch, sunDir), g = 0.55;
        light *= 0.35 + 0.65 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5);
        // Glow round a flame has an exact answer: no steps needed.
        float glow = 0.0;
        vec3 dir = ray / stretch;
        for (int i = 0; i < FIRES; i++) {
          vec3 q = fires[i] - eye;
          float along = dot(q, dir), h = sqrt(max(dot(q, q) - along * along, 0.0) + 0.02);
          glow += (atan((end * stretch - along) / h) + atan(along / h)) / h * smoothstep(3.0, 0.2, h) * (0.9 + 0.1 * sin(time * 9.0 + float(i) * 2.1) * sin(time * 5.3 + float(i)));
        }
        gl_FragColor = vec4(light, clear, glow, z);
      }`, {
      tDepth: { value: null }, size: { value: new THREE.Vector2() }, nearFar: { value: new THREE.Vector2() }, halfTan: { value: new THREE.Vector2() },
      toWorld: { value: camera.matrixWorld }, toShadow: { value: sun.shadow.matrix }, sunDir: { value: SUN_DIR }, fires: { value: fires },
      time: { value: 0 }, indoor, hasShadow: { value: 0 }, tMist: { value: mistTexture() }, tShadow: { value: null },
    }, { STEPS: 10, FIRES: fires.length });
    this.blur = effect(/* glsl */`
      uniform sampler2D tRaw;
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(tRaw, 0) - 1;
        vec4 c = texelFetch(tRaw, at, 0), sum = vec4(0.0);
        float all = 0.0;
        for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
          vec4 s = texelFetch(tRaw, clamp(at + ivec2(x, y), ivec2(0), last), 0);
          float w = max(1e-3, 1.0 - abs(s.a - c.a) / (0.12 * c.a + 0.05));
          sum += s * w;
          all += w;
        }
        gl_FragColor = vec4(sum.rgb / all, c.a);
      }`, { tRaw: { value: this.raw.texture } });
  }

  setSteps(n: number) { setSteps(this.march, n); }
  tick(dt: number) { this.march.uniforms.time.value += dt; }

  override setSize(w: number, h: number) {
    this.size.set(Math.max(1, Math.ceil(w / 4)), Math.max(1, Math.ceil(h / 4)));
    this.raw.setSize(this.size.x, this.size.y);
    this.result.setSize(this.size.x, this.size.y);
  }

  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const u = this.march.uniforms, cam = this.camera, shadow = this.sun.shadow.map?.depthTexture ?? null;
    u.tDepth.value = read.depthTexture;
    u.size.value.set(Math.floor(read.width), Math.floor(read.height));
    u.nearFar.value.set(cam.near, cam.far);
    this.depth.value = read.depthTexture;
    this.nearFar.value.set(cam.near, cam.far);
    this.texel.value.set(1 / read.width, 1 / read.height);
    u.halfTan.value.set(1 / cam.projectionMatrix.elements[0], 1 / cam.projectionMatrix.elements[5]);
    u.tShadow.value = shadow;
    u.hasShadow.value = shadow ? 1 : 0;
    for (const [target, material] of [[this.raw, this.march], [this.result, this.blur]] as const) {
      this.quad.material = material;
      renderer.setRenderTarget(target);
      this.quad.render(renderer);
    }
  }
}

/** Depth of field: a third-size blurred copy of whatever lies behind the fight, mixed in by distance. */
export class DepthOfField extends Pass {
  readonly result = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  /** Distance where blur begins, and how much further until it is full. */
  readonly range = new THREE.Vector2(8, 12);
  readonly on = { value: 1 };
  private readonly gather: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super();
    this.needsSwap = false;
    this.gather = effect(/* glsl */`
      ${DISTANCE}
      uniform sampler2D tColor; uniform vec2 range;
      varying vec2 vUv;
      void main() {
        vec3 sum = min(texture(tColor, vUv).rgb, vec3(8.0)) * 0.001;
        float all = 0.001, own = smoothstep(range.x, range.x + range.y, distanceAt(ivec2(vUv * size)));
        float reach = 0.0085 * max(own, 0.3), turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        for (int i = 0; i < STEPS; i++) {
          float r = sqrt((float(i) + 0.5) / float(STEPS)), a = float(i) * 2.399963 + turn;
          vec2 uv = vUv + vec2(cos(a) * size.y / size.x, sin(a)) * r * reach;
          // Only out-of-focus things may spread, so sharp fighters leave no halo.
          float w = smoothstep(range.x, range.x + range.y, distanceAt(ivec2(uv * size)));
          sum += min(texture(tColor, uv).rgb, vec3(8.0)) * w;
          all += w;
        }
        gl_FragColor = vec4(sum / all, 1.0);
      }`, { tDepth: { value: null }, tColor: { value: null }, size: { value: new THREE.Vector2() }, nearFar: { value: new THREE.Vector2() }, range: { value: this.range } }, { STEPS: 10 });
    this.quad.material = this.gather;
  }

  setSteps(n: number) {
    this.enabled = n > 0;
    this.on.value = n > 0 ? 1 : 0;
    if (n) setSteps(this.gather, n);
  }

  override setSize(w: number, h: number) {
    this.result.setSize(Math.max(1, Math.ceil(w / 3)), Math.max(1, Math.ceil(h / 3)));
  }

  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const u = this.gather.uniforms;
    u.tDepth.value = read.depthTexture;
    u.tColor.value = read.texture;
    u.size.value.set(Math.floor(read.width), Math.floor(read.height));
    u.nearFar.value.set(this.camera.near, this.camera.far);
    renderer.setRenderTarget(this.result);
    this.quad.render(renderer);
  }
}

/** Sunbeams in the haze, and how strongly fires glow in it. */
export const AIR = { beams: { value: new THREE.Vector3(0.4, 0.372, 0.332) }, fireGlow: { value: 0.016 } };

/** Teach the output pass to combine everything while it tone-maps, then grade the colours. */
export function finish(output: OutputPass, ao: AmbientOcclusion, fog: VolumetricFog, dof: DepthOfField, motion: MotionBlur) {
  const time = { value: 0 };
  Object.assign(output.uniforms, {
    tAo: { value: ao.texture }, aoSize: { value: ao.size }, tFog: { value: fog.result.texture }, fogSize: { value: fog.size },
    tSoft: { value: dof.result.texture }, softRange: { value: dof.range }, softOn: dof.on, haze: { value: HAZE }, ...AIR, time, indoor: fog.indoor, tDepth: fog.depth, nearFar: fog.nearFar, texel: fog.texel,
    tTrail: { value: motion.trail.texture }, trailOn: motion.trailOn, toLast: motion.toLast, turnOn: motion.turnOn,
  });
  const m = output.material;
  const swap = (from: string, to: string) => {
    if (!m.fragmentShader.includes(from)) throw new Error(`OutputPass shader changed: cannot find "${from}"`);
    m.fragmentShader = m.fragmentShader.replace(from, () => to);
  };
  swap('uniform sampler2D tDiffuse;', /* glsl */`
    uniform sampler2D tDiffuse, tAo, tFog, tSoft, tTrail; uniform mat4 toLast; uniform float trailOn, turnOn; uniform highp sampler2D tDepth;
    uniform vec2 nearFar, texel, aoSize, fogSize, softRange; uniform vec3 haze, beams; uniform float softOn, time, indoor, fireGlow;
    float farAway(float d) { return nearFar.x * nearFar.y / (nearFar.y - d * (nearFar.y - nearFar.x)); }
    float distanceAt(vec2 uv) { return farAway(texture2D(tDepth, uv).r); }
    float softness(float z) { return smoothstep(softRange.x, softRange.x + softRange.y, z); }
    /** Weights for the four nearest pixels of a small buffer, leaving out any that belong to another surface. */
    vec4 share(vec2 f, vec4 z, float mine, float slack) {
      vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
      w *= max(vec4(0.001), 1.0 - abs(z - mine) / (slack * mine + 0.02));
      return w / dot(w, vec4(1.0));
    }`);
  swap('gl_FragColor = texture2D( tDiffuse, vUv );', /* glsl */`
    gl_FragColor = texture2D(tDiffuse, vUv);
    vec3 light = gl_FragColor.rgb;
    vec2 p = vUv * aoSize - 0.5, f = fract(p), o = (floor(p) + 0.5) / aoSize, e = 1.0 / aoSize;
    vec2 a = texture2D(tAo, o).rg, b = texture2D(tAo, o + vec2(e.x, 0.0)).rg, c = texture2D(tAo, o + vec2(0.0, e.y)).rg, d = texture2D(tAo, o + e).rg;
    vec4 z = vec4(a.g, b.g, c.g, d.g);
    float mine = distanceAt(vUv);

    // Averaged with its neighbours, so the edge between sharp and soft is not a staircase.
    float soft = 0.5 * softness(mine) + 0.25 * (softness(distanceAt(vUv + texel)) + softness(distanceAt(vUv - texel)));
    vec3 far = texture2D(tSoft, vUv).rgb;

    // Motion blur: what swept across this spot while the shutter was open is a little further along its path now.
    vec4 trail = texture2D(tTrail, vUv) * trailOn;
    vec2 go = trail.xy;
    bool swept = trail.a > 0.5 && dot(go / texel, go / texel) > 1.5;
    if (!swept && turnOn > 0.0 && mine > softRange.x - 0.9) { // the view turned: only what lies behind the fight smears
      vec4 was = toLast * vec4(vUv * 2.0 - 1.0, textureLod(tDepth, vUv, 0.0).r * 2.0 - 1.0, 1.0);
      go = (vUv - (was.xy / was.w * 0.5 + 0.5)) * turnOn;
      go *= min(1.0, 0.035 / max(length(go), 1e-5));
    }
    if (dot(go / texel, go / texel) > 1.5) {
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), near = trail.b / max(trail.a, 0.01);
      bool own = swept && abs(mine - near) < 0.14;
      vec3 sum = min(light, vec3(8.0)), farSum = far, behind = vec3(0.0);
      float hits = 1.0, gaps = 0.0;
      if (swept && !own) { behind = sum; gaps = 1.0; sum = vec3(0.0); hits = 0.0; }
      for (int i = 0; i < 8; i++) {
        float k = (float(i) + jitter) / 8.0;
        vec2 uv = vUv + go * (swept ? k * sqrt(k) : k - 0.5); // densest where the blade is now, thinning out behind it
        float z = farAway(textureLod(tDepth, uv, 0.0).r);
        vec3 there = min(textureLod(tDiffuse, uv, 0.0).rgb, vec3(8.0));
        if (swept ? abs(z - near) < 0.14 : z > softRange.x - 1.2) { sum += there; hits += 1.0; }
        else if (own) { behind += there; gaps += 1.0; }
        farSum += swept ? far : textureLod(tSoft, uv, 0.0).rgb;
      }
      if (swept) {
        // How solid it looks: the blade itself mostly stays, so a fast swing can still be read; its trail thins out.
        float solid = pow(hits / 9.0, 0.75);
        if (own) solid = gaps > 0.0 ? max(solid, 0.72) : 1.0;
        light = mix(behind / max(gaps, 1.0), sum / max(hits, 1.0), hits > 0.0 ? solid : 0.0);
      } else light = sum / hits;
      far = farSum / 9.0;
    }
    light = mix(light, far, softOn * soft);

    float ao = dot(share(f, z, mine, 0.05), vec4(a.r, b.r, c.r, d.r));
    // Direct sun and glints are not skylight, so bright pixels keep more of their light.
    ao = mix(ao, 1.0, 0.6 * smoothstep(0.35, 1.6, dot(light, vec3(0.2126, 0.7152, 0.0722))));
    light *= pow(vec3(ao), vec3(0.94, 1.0, 1.05)); // light bounced off skin and earth is warm

    p = vUv * fogSize - 0.5; f = fract(p); o = (floor(p) + 0.5) / fogSize; e = 1.0 / fogSize;
    vec4 fa = texture2D(tFog, o), fb = texture2D(tFog, o + vec2(e.x, 0.0)), fc = texture2D(tFog, o + vec2(0.0, e.y)), fd = texture2D(tFog, o + e);
    vec4 w = share(f, vec4(fa.a, fb.a, fc.a, fd.a), mine, 0.15);
    vec3 air = fa.rgb * w.x + fb.rgb * w.y + fc.rgb * w.z + fd.rgb * w.w;
    light = light * air.g + haze * 0.62 * (1.0 - 0.85 * indoor) * (1.0 - air.g) + beams * air.r + vec3(1.0, 0.42, 0.14) * fireGlow * air.b;
    gl_FragColor.rgb = light;`);
  // The newer shader language: only that can read a texture without the driver having to do it for every pixel.
  m.glslVersion = THREE.GLSL3;
  m.vertexShader = m.vertexShader.replace(/\battribute\b/g, 'in').replace(/\bvarying\b/g, 'out');
  m.fragmentShader = m.fragmentShader.replace(/\bvarying\b/g, 'in').replace(/\btexture2D\b/g, 'texture').replace(/\bgl_FragColor\b/g, 'picture')
    .replace(/void main\(\)/, 'out highp vec4 picture;\n$&');
  // Colour grade, on the finished picture: grim and desaturated, blood excepted.
  const end = m.fragmentShader.lastIndexOf('}');
  m.fragmentShader = `${m.fragmentShader.slice(0, end)}
    vec3 g = clamp(picture.rgb, 0.0, 1.0);
    float l = dot(g, vec3(0.299, 0.587, 0.114));
    float red = smoothstep(0.08, 0.35, g.r - 2.7 * max(g.g, g.b));
    g = mix(vec3(l), g, mix(0.8, 1.04, red));
    g = mix(g, g * g * (3.0 - 2.0 * g), 0.34);                                  // contrast
    g += vec3(-0.012, 0.002, 0.016) * (1.0 - smoothstep(0.0, 0.5, l));          // cold shadows
    g *= mix(vec3(1.0), vec3(1.035, 1.005, 0.94), smoothstep(0.3, 0.9, l));     // warm highlights
    float grain = fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    g += grain * 0.022 * (1.0 - 0.6 * l);
    picture.rgb = g;
  }`;
  return time;
}
