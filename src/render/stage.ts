import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { buildArena, type Arena } from '../arena/arena';
import type { MapLook } from '../arena/maps';
import { clamp } from '../core/maths';
import type { Being } from '../game/being';
import { AmbientOcclusion } from './ao';
import { MotionBlur } from './motion';
import { Particles } from './particles';
import { DepthOfField, finish, VolumetricFog } from './post';
import { FrameWatch, QUALITY, saveQuality, savedQuality } from './quality';
import { SUN_DIR } from './sky';

const SUN_OFFSET = SUN_DIR.clone().multiplyScalar(13.2);

/** Everything that puts the picture on the screen: the place, the camera, the effects over it, and how much of that this machine can manage. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.05, 500);
  readonly arena: Arena;
  readonly particles: Particles;
  readonly frames = new FrameWatch();
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly ao: AmbientOcclusion;
  private readonly fog: VolumetricFog;
  private readonly dof: DepthOfField;
  private readonly motion: MotionBlur;
  private readonly gradeTime: { value: number };
  private quality = 0;
  /** Too slow, but in the middle of a fight: step down when it ends. */
  private lowerLater = false;
  /** Shaders built so far, kept even while nothing uses them. */
  private readonly kept = new Set<unknown>();

  constructor(container: HTMLElement) {
    const r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' }); // the composer's target does the anti-aliasing
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(r.domElement);
    this.renderer = r;
    const rt = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const arena = this.arena = buildArena(this.scene, r);
    this.particles = new Particles(this.scene, arena.burning);
    this.ao = new AmbientOcclusion(this.camera);
    this.fog = new VolumetricFog(this.camera, arena.sun, arena.fires, arena.indoor);
    this.dof = new DepthOfField(this.camera);
    this.motion = new MotionBlur(this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.25, 0.35, 0.88);
    const output = new OutputPass();
    this.gradeTime = finish(output, this.ao, this.fog, this.dof, this.motion);
    for (const pass of [this.ao, this.fog, this.bloom, this.dof, output]) this.composer.addPass(pass);
    window.addEventListener('resize', () => this.resize());
    this.setQuality(savedQuality());
  }

  /** What was clicked on when somebody clicks the picture itself. */
  get canvas() { return this.renderer.domElement; }

  /** Make the place look like a map. */
  show(map: MapLook) {
    this.arena.show(map);
    this.particles.dustTint = map.dust;
    this.particles.flakes.visible = map.snow > 0;
  }

  setFov(fov: number) {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** The sun's shadows are only sharp near one spot: keep it on the fight. */
  lightUp(focus: THREE.Vector3) {
    const { sun } = this.arena;
    sun.position.copy(focus).add(SUN_OFFSET);
    sun.target.position.copy(focus);
    sun.target.updateMatrixWorld();
  }

  /** How far away things stay sharp, in metres; moves there by `share`. */
  focusTo(far: number, share: number) {
    this.dof.range.x += (far - this.dof.range.x) * share;
  }

  /** Let smoke, dust and haze drift. */
  drift(dt: number) {
    this.particles.update(dt);
    this.fog.tick(dt);
  }

  draw(fighters: Being[], now: number, dt: number) {
    this.gradeTime.value = now / 1000;
    this.particles.setView(this.composer.renderTarget1.height, this.camera.fov);
    this.arena.puddles.update(this.renderer, this.scene, this.camera, dt, QUALITY[this.quality].mirror);
    this.motion.update(this.renderer, fighters, dt);
    this.composer.render();
  }

  /** Draw one picture from here behind the loading screen, wait until it is really drawn, and keep the shaders it needed. */
  rehearse(x: number, y: number, z: number, keep = true) {
    const gl = this.renderer.getContext();
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0.9, -2);
    this.camera.updateMatrixWorld();
    this.arena.update(1 / 60, this.camera.position);
    this.arena.puddles.update(this.renderer, this.scene, this.camera, 1 / 60, 1);
    this.composer.render();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    if (!keep) return;
    for (const p of (this.renderer.info.programs ?? []) as unknown as { usedTimes: number }[]) if (!this.kept.has(p)) {
      this.kept.add(p);
      p.usedTimes++;
    }
  }

  /** Get the next level down ready too, in case this machine needs it. `draw` rehearses a picture. */
  rehearseLower(draw: () => void) {
    const level = this.quality;
    if (level + 1 >= QUALITY.length) return;
    for (const l of [level + 1, level]) {
      this.setQuality(l);
      draw();
    }
  }

  /** Step quality down while this machine can't keep up. */
  watchFrameRate(ms: number, menu: boolean, fighting: boolean) {
    if (this.quality >= QUALITY.length - 1) return;
    // The menu is a heavier view than the fight, and a small judder there does no harm.
    const avg = this.frames.add(ms, menu);
    if (!avg) return;
    // The change itself costs a few frames: between fights nobody notices, in the middle of one they do.
    if (fighting && avg < 30) this.lowerLater = true;
    else this.lowerQuality(avg > 35 ? 2 : 1, !menu);
  }

  /** The fight is over: now is the time to step down, if that was put off. */
  fightEnded() {
    if (this.lowerLater) this.lowerQuality(1, true);
  }

  private lowerQuality(by: number, save: boolean) {
    this.lowerLater = false;
    this.setQuality(Math.min(QUALITY.length - 1, this.quality + by));
    if (save) saveQuality(this.quality);
  }

  private setQuality(level: number) {
    this.quality = level;
    const q = QUALITY[level];
    // Top level: at least 1.5x on standard screens for crisper edges and armour detail.
    this.renderer.setPixelRatio(level === 0 ? clamp(window.devicePixelRatio, q.scale, 2) : q.scale);
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (t.samples === q.samples) continue;
      t.samples = q.samples;
      t.dispose();
    }
    this.bloom.enabled = q.bloom;
    this.ao.setSamples(q.ao);
    this.fog.setSteps(q.fog);
    this.dof.setSteps(q.dof);
    this.motion.enabled = q.blur;
    const shadow = this.arena.sun.shadow;
    shadow.radius = q.soft;
    if (shadow.mapSize.x !== q.shadow) {
      shadow.mapSize.set(q.shadow, q.shadow);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this.resize();
    this.frames.changed();
  }

  private resize() {
    const { innerWidth: w, innerHeight: h } = window, { canvas } = this;
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.bloom.setSize(w, h);
    this.arena.puddles.setSize(canvas.width, canvas.height);
    this.motion.setSize(canvas.width, canvas.height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
