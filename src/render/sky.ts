import * as THREE from 'three';
import { MAPS, type MapLook } from '../arena/maps';

/** From the ground toward the sun. */
export const SUN_DIR = new THREE.Vector3(6, 11, 4).normalize();
/** Haze at the horizon; distant scenery fades to this. */
export const HAZE = new THREE.Color(MAPS[0].haze);

/**
 * A high-dynamic-range sky, painted once for each map: by default heavy broken overcast with the sun burning
 * through, many times brighter than white where it does. It is both the backdrop and the light
 * source for reflections, so armour mirrors the same clouds that are overhead. Returns the painter.
 */
export function buildSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    uniforms: { sun: { value: SUN_DIR }, haze: { value: HAZE }, fill: { value: 0 }, ...Object.fromEntries(Object.entries(MAPS[0].sky).map(([k, value]) => [k, { value }])) },
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform vec3 sun, haze, ground, low, high, pale, dark, glow; uniform float fill, bounce, cover, stars;
      varying vec3 vDir;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0, a = 0.5;
        for (int i = 0; i < 7; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.52; }
        return s;
      }
      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0), s = max(dot(d, sun), 0.0);
        // Clouds lie on a flat layer overhead, so they crowd together toward the horizon.
        vec2 p = d.xz / (up + 0.16) * 1.15 + 3.7;
        vec2 bend = vec2(fbm(p * 0.8 + 11.0), fbm(p * 0.8 + 29.0));
        float body = fbm(p * 0.9 + bend * 1.6);
        float toSun = fbm((p + (sun.xz / (sun.y + 0.16) * 1.15 + 3.7 - p) * 0.06) * 0.9 + bend * 1.6);
        body += cover; toSun += cover;
        float thick = smoothstep(0.36, 0.72, body);
        float lit = clamp(0.5 + (body - toSun) * 3.2, 0.0, 1.0); // edges facing the sun
        vec3 blue = mix(low, high, up);
        vec3 cloud = mix(pale, dark, thick) * mix(0.72, 1.3, lit);
        if (stars > 0.0 && fill < 0.5) {
          vec3 g = d * 170.0, cell = floor(g);
          float h = hash(cell.xy + cell.z * 17.3);
          vec3 off = g - cell - 0.5 - 0.3 * vec3(hash(cell.yz + 3.0), hash(cell.xz + 5.0), hash(cell.xy + 9.0));
          blue += stars * step(0.985, h) * smoothstep(0.34, 0.05, length(off)) * mix(0.25, 1.6, pow(hash(cell.zx + 1.7), 4.0)) * vec3(0.85, 0.92, 1.0);
        }
        vec3 c = mix(blue, cloud, smoothstep(0.26, 0.46, body));
        // The sun behind it all: a wide glow, and a fierce core where the cloud is thin.
        float thin = 1.0 - 0.8 * thick;
        c += glow * (0.5 * pow(s, 6.0) * thin + 2.2 * pow(s, 60.0) * thin + 14.0 * pow(s, 900.0) * thin);
        c = mix(haze, c, smoothstep(0.0, 0.3, d.y));
        c = mix(c, ground, smoothstep(0.0, -0.1, d.y));
        // As a light source: brighter, with light bounced off pale stands and people round the sides.
        c *= mix(1.0, mix(1.7, 1.25, smoothstep(-0.05, 0.1, d.y)), fill);
        c += fill * bounce * vec3(0.32, 0.3, 0.27) * exp(-pow(d.y * 5.0, 2.0)) * (0.5 + 0.5 * sin(atan(d.x, d.z) * 4.0));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), material);
  const painting = new THREE.Scene();
  painting.add(dome);
  const target = new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  scene.background = target.texture;
  let last: THREE.WebGLRenderTarget | null = null;
  return (look: MapLook) => {
    HAZE.set(look.haze);
    for (const [k, v] of Object.entries(look.sky)) material.uniforms[k].value = v;
    material.uniforms.fill.value = 0;
    new THREE.CubeCamera(0.1, 50, target).update(renderer, painting);
    const pmrem = new THREE.PMREMGenerator(renderer);
    material.uniforms.fill.value = 1;
    const light = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
    new THREE.CubeCamera(0.1, 50, light).update(renderer, painting);
    last?.dispose();
    last = pmrem.fromCubemap(light.texture);
    scene.environment = last.texture;
    light.dispose();
    pmrem.dispose();
  };
}
