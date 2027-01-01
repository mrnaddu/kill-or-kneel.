import * as THREE from 'three';
import { rand } from '../core/maths';

/** Things on this layer are drawn in shadows and reflections. Detailed heads are not; a simple stand-in is. */
export const SIMPLE_LAYER = 1;

const SIZE = 512;
/** Muddy water standing in the pit: where it is, and a mirror image of the scene to show in it. */
export class Puddles {
  readonly enabled = { value: 1 };
  /** How full they are; 0 is dry ground. */
  readonly full = { value: 1 };
  /** What they reflect when there is no mirror image: roughly the sky. */
  readonly calm = { value: new THREE.Vector3(0.42, 0.41, 0.39) };
  private readonly wet: Uint8ClampedArray;
  private readonly mask: THREE.CanvasTexture;
  private readonly target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
  private readonly mirror = new THREE.PerspectiveCamera();
  private readonly toMirror = { value: new THREE.Matrix4() };
  private readonly time = { value: 0 };
  private readonly look = new THREE.Vector3();
  private skip = 0;

  constructor(private readonly radius: number) {
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, SIZE, SIZE);
    g.globalCompositeOperation = 'lighter';
    // Each puddle is a cluster of soft blobs; the shader's threshold turns them into one wandering shoreline.
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2 + rand(-0.3, 0.3), r = Math.sqrt(rand(0.03, 0.8)) * SIZE * 0.47;
      const x = SIZE / 2 + Math.cos(a) * r, y = SIZE / 2 + Math.sin(a) * r, big = rand(16, 36), lie = rand(0, Math.PI);
      for (let k = 0; k < 9; k++) {
        const along = rand(-1, 1) * big * 1.1, across = rand(-0.5, 0.5) * big;
        const bx = x + Math.cos(lie) * along - Math.sin(lie) * across, by = y + Math.sin(lie) * along + Math.cos(lie) * across, br = big * rand(0.35, 0.95);
        const grad = g.createRadialGradient(bx, by, 0, bx, by, br);
        grad.addColorStop(0, 'rgba(120,120,120,1)');
        grad.addColorStop(1, 'rgba(0,0,0,1)');
        g.fillStyle = grad;
        g.beginPath();
        g.arc(bx, by, br, 0, Math.PI * 2);
        g.fill();
      }
    }
    this.wet = g.getImageData(0, 0, SIZE, SIZE).data;
    this.mask = new THREE.CanvasTexture(c);
    this.mask.flipY = false;
    this.mirror.layers.set(SIMPLE_LAYER);
  }

  /** How much standing water there is at a spot, 0 to 1. */
  depthAt(x: number, z: number) {
    const u = Math.floor((x / this.radius / 2 + 0.5) * SIZE), v = Math.floor((z / this.radius / 2 + 0.5) * SIZE);
    if (u < 0 || v < 0 || u >= SIZE || v >= SIZE) return 0;
    return Math.min(1, Math.max(0, ((this.wet[(v * SIZE + u) * 4] / 255) * this.full.value - 0.42) / 0.12));
  }

  /** Add damp earth and water to the ground's material. */
  apply(m: THREE.MeshStandardMaterial) {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        tWet: { value: this.mask }, tMirror: { value: this.target.texture }, toMirror: this.toMirror, waterTime: this.time, mirrorOn: this.enabled, full: this.full, calm: this.calm, wetSpan: { value: this.radius * 2 },
      });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 toMirror; varying vec4 vMirror; varying vec2 vGround;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 onGround = modelMatrix * vec4(transformed, 1.0); vGround = onGround.xz; vMirror = toMirror * onGround;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tWet, tMirror; uniform float waterTime, mirrorOn, wetSpan, full; uniform vec3 calm; varying vec4 vMirror; varying vec2 vGround;')
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          float grit = dot(diffuseColor.rgb, vec3(1.0));
          float wet = texture2D(tWet, vGround / wetSpan + 0.5).r * full + (min(grit, 0.9) - 0.35) * -0.12 * full;
          float pool = smoothstep(0.42, 0.54, wet), damp = smoothstep(0.08, 0.42, wet);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.5, 0.47, 0.45), damp) * mix(1.0, 0.62, pool);
          roughnessFactor = mix(mix(roughnessFactor, roughnessFactor * 0.6, damp), 0.07, pool);`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, pool));')
        .replace('#include <opaque_fragment>', `
          if (pool > 0.0) {
            vec2 ripple = vec2(sin(vGround.x * 23.0 + waterTime * 1.7) + sin(vGround.y * 31.0 - waterTime * 1.3), sin(vGround.y * 27.0 + waterTime * 1.5) + sin(vGround.x * 37.0 - waterTime * 1.1)) * 0.0016 / max(2.5, vMirror.w);
            vec3 seen = mix(calm, texture2D(tMirror, vMirror.xy / vMirror.w + ripple).rgb, mirrorOn);
            float graze = 1.0 - saturate(dot(normalize(vViewPosition), nonPerturbedNormal));
            float shine = 0.16 + 0.84 * graze * graze * graze;
            outgoingLight = mix(outgoingLight, totalDiffuse * (1.0 - shine) + min(seen, vec3(3.0)) * shine + min(reflectedLight.directSpecular, vec3(1.5)), pool);
          }
          #include <opaque_fragment>`);
    };
  }

  setSize(w: number, h: number) {
    this.target.setSize(Math.max(1, Math.round(w * 0.4)), Math.max(1, Math.round(h * 0.4)));
  }

  /** Draw the scene as seen from under the ground. `every`: redraw each n-th frame; 0 turns it off. */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number, every: number) {
    this.time.value += dt;
    this.enabled.value = every ? 1 : 0;
    if (!every || !this.full.value || ++this.skip % every) return;
    const m = this.mirror;
    camera.updateMatrixWorld();
    m.position.setFromMatrixPosition(camera.matrixWorld);
    camera.getWorldDirection(this.look).add(m.position);
    m.position.y *= -1;
    this.look.y *= -1;
    m.up.set(0, 1, 0);
    m.lookAt(this.look);
    m.projectionMatrix.copy(camera.projectionMatrix);
    m.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    m.near = camera.near;
    m.far = camera.far;
    m.updateMatrixWorld();
    this.toMirror.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(m.projectionMatrix).multiply(m.matrixWorldInverse);
    const shadows = renderer.shadowMap.autoUpdate, before = renderer.getRenderTarget();
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, m);
    renderer.setRenderTarget(before);
    renderer.shadowMap.autoUpdate = shadows;
  }
}
