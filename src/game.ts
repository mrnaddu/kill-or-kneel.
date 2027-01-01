import RAPIER from '@dimforge/rapier3d';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { AmbientOcclusion } from './ao';
import { Particles } from './particles';
import { MotionBlur } from './motion';
import { DepthOfField, finish, VolumetricFog } from './post';
import { SIMPLE_LAYER, type Puddles } from './puddles';
import { SUN_DIR } from './sky';
import { AIController } from './ai';
import { Beast } from './beast';
import { readyBeast } from './beastbody';
import { BeastMind } from './beastmind';
import type { BeastKind } from './beastshapes';
import type { Being } from './being';
import { ARENA_R, buildArena, WAITING_Z, type Arena } from './arena';
import { Entrance } from './entrance';
import { faceFor } from './outfit';
import type { Crowd } from './crowd';
import { loadKnightAsset } from './knight';
import { Fighter, GROUND_BIT, WALL_BIT, type ColliderInfo, type Part } from './fighter';
import type { Loadout } from './loadout';
import { MAPS } from './maps';
import { MATCHES, type Match, type Opponent } from './matches';
import { Fx } from './fx';
import { Hud } from './hud';
import { Input } from './input';
import { FrameWatch, QUALITY, saveQuality, savedQuality } from './quality';
import { CHARACTER_LIST, foeLoadout, LOOKS, playerLoadout, ROSTER, WEAPON_LIST, type CharacterId } from './roster';
import { Sfx, type Place } from './sfx';
import { clamp, expDamp, pick, rand } from './maths';
import { groups, tv } from './util';
import { judge, LABEL, maul, type MaulKind } from './strike';
import { WEAPONS, type WeaponDef, type WeaponPart } from './weapons';

type WeaponHit = Extract<ColliderInfo, { kind: 'weapon' }>;
type PartHit = Extract<ColliderInfo, { kind: 'part' }>;

const STEP = 1 / 120;
const SENS = 0.0023;
/** Ignore restart clicks this long after dying (ms), so a last frantic swing doesn't skip the death. */
const RESTART_DELAY = 700;
const HAND_X = 0.62;
const HAND_TOP = 0.48;
const HAND_BOTTOM = -0.55;
const SUN_OFFSET = SUN_DIR.clone().multiplyScalar(13.2);

/** Weapon parts that knock rather than ring. */
const WOODEN = /shaft|haft|grip/;
const $ = (id: string) => document.getElementById(id)!;

/** A choice on the home page, remembered between visits. */
const saved = (key: string, list: { id: string }[]) => {
  let id: string | null = null;
  try { id = localStorage.getItem(`steelbound.${key}`); } catch { /* private window */ }
  return Math.max(0, list.findIndex((x) => x.id === id));
};
const save = (key: string, id: string) => { try { localStorage.setItem(`steelbound.${key}`, id); } catch { /* private window */ } };

const halfLength = (p: WeaponPart) => (p.shape === 'ball' ? 0 : p.size[1]);

/** What there is to settle before a fight, in the order the menu lists it. */
const TABS = ['fighter', 'weapon', 'match', 'map'] as const;
type Tab = (typeof TABS)[number];

/** What is said to have been bitten. */
const BITTEN: Record<string, string> = { head: 'NECK', torso: 'SHOULDER', pelvis: 'HIP', upper: 'ARM', fore: 'ARM', thigh: 'LEG', shin: 'LEG', foot: 'FOOT' };

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly ao: AmbientOcclusion;
  private readonly fog: VolumetricFog;
  private readonly dof: DepthOfField;
  private readonly motion: MotionBlur;
  private readonly gradeTime: { value: number };
  private readonly puddles: Puddles;
  private readonly particles: Particles;
  /** Fighters whose fall has already raised dust. */
  private readonly landed = new WeakSet<Being>();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(62, 1, 0.05, 500);
  private readonly sun: THREE.DirectionalLight;
  private readonly crowd: Crowd;
  private readonly arena: Arena;
  private readonly fx: Fx;
  private readonly sfx = new Sfx();
  private readonly hud = new Hud();
  private readonly input: Input;
  private world: RAPIER.World | null = null;
  private events: RAPIER.EventQueue | null = null;
  private readonly registry = new Map<number, ColliderInfo>();
  private fighters: Being[] = [];
  private ais: (AIController | BeastMind)[] = [];
  private player: Fighter | null = null;
  /** Everyone in this round, and the one you are up against. */
  private foes: Being[] = [];
  private enemy: Being | null = null;
  private corpses: Being[] = [];
  private match: Match = MATCHES[saved('match', MATCHES)];
  private map = MAPS[saved('map', MAPS)];
  /** What the home page shows: your fighter waiting in the pen, or who you will meet, in the ring. */
  private view: 'pen' | 'ring' = 'pen';
  /** Which of the menu's rows is open. */
  private tab: Tab = 'fighter';
  private ringAngle = 0;
  private nextRoar = 0;

  private mode: 'demo' | 'play' = 'demo';
  private paused = false;
  private over = false;
  private diedAt = 0;
  private roundOver = false;
  private nextRoundTimer = 0;
  private entrance: Entrance | null = null;
  /** Which gate a new challenger is still walking in through. */
  private arriving = -1;
  /** Invisible walls across the two gateways. */
  private gateWalls: RAPIER.Collider[][] = [[], []];
  private idle = 0;
  private readied = 0;
  private bannerTimer = -1;
  private round = 0;
  private kills = 0;
  private charIdx = 1;
  private weapIdx = 0;
  private cameraView: 'tpp' | 'fpp' = 'tpp';
  private playerCharacter: CharacterId = 'aldric';
  private playerWeapon: WeaponDef = WEAPONS.longsword;
  private readonly playerHand = new THREE.Vector2(0.05, -0.1);

  private acc = 0;
  private timeScale = 1;
  private slowmo = 0;
  private readonly cooldowns = new Map<number, number>();
  private shake = 0;
  /** How far the camera has moved out and up to look past you at an animal, 0 to 1. */
  private lookPast = 0;
  private previewAngle = -0.22;
  private dragging = false;
  private dragX = 0;
  private last = performance.now();
  private wasLocked = false;
  private quality = 0;
  private readonly frames = new FrameWatch();
  /** Too slow, but in the middle of a fight: step down when it ends. */
  private lowerLater = false;
  private readonly camPos = new THREE.Vector3(-1.4, 1.32, WAITING_Z + 3.1);
  private readonly camLook = new THREE.Vector3(-0.7, 1.02, WAITING_Z);
  private readonly projV = new THREE.Vector3();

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
    this.sun = arena.sun;
    this.crowd = arena.crowd;
    this.crowd.onVoice = (voice, power) => { if (this.mode === 'play') this.sfx.voice(voice, power); };
    this.puddles = arena.puddles;
    this.particles = new Particles(this.scene, arena.burning);
    this.ao = new AmbientOcclusion(this.camera);
    this.fog = new VolumetricFog(this.camera, this.sun, arena.fires, arena.indoor);
    this.dof = new DepthOfField(this.camera);
    this.motion = new MotionBlur(this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.25, 0.35, 0.88);
    const output = new OutputPass();
    this.gradeTime = finish(output, this.ao, this.fog, this.dof, this.motion);
    for (const pass of [this.ao, this.fog, this.bloom, this.dof, output]) this.composer.addPass(pass);
    this.fx = new Fx(this.scene);
    this.input = new Input(r.domElement);
    window.addEventListener('resize', () => this.resize());
    this.setQuality(savedQuality());
    this.bindUi();
  }

  /** Rapier's WebAssembly is already compiled (streamed in as a module dependency). */
  async init() {
    performance.mark('physics-ready');
    await loadKnightAsset(); // no fighters without it: main.ts tells the player
    performance.mark('models-ready');
    this.showMap();
    try {
      await this.rehearse();
    } catch (err) {
      console.warn('Warm-up failed; the first fight may stutter.', err);
    }
    performance.mark('rehearsed');
    this.startDemo();
    performance.mark('demo-ready');
    void this.gather(this.match);
    $('loading').classList.add('hidden');
    this.renderer.setAnimationLoop(this.frame);
  }

  /**
   * Draw everything a fight can show once, unseen: every opponent, blood, sparks, dust, stumps. The graphics
   * driver builds each shader the first time it is drawn, and doing that mid-fight freezes the picture.
   */
  private async rehearse() {
    const breathe = () => new Promise<void>((r) => setTimeout(r, 0));
    const say = (text: string) => { $('loadingStatus').textContent = text; };
    say('Tuning the steel…');
    await this.sfx.prepare(breathe);
    say('Arming the fighters…');
    for (let i = 0; i < ROSTER.length; i++) {
      await breathe();
      this.readyFace(i);
    }
    const gl = this.renderer.getContext(), px = new Uint8Array(4);
    const arms = Object.values(WEAPONS), chosen = this.playerCharacter, final = this.quality;
    const side = new THREE.Vector3(1, 0, 0), people = () => this.fighters.filter((f) => !f.beast);
    const draw = (x: number, y: number, z: number) => {
      for (const f of this.fighters) {
        f.sync(1);
        f.updateStains(1 / 60);
      }
      this.camera.position.set(x, y, z);
      this.camera.lookAt(0, 0.9, -2);
      this.camera.updateMatrixWorld();
      this.arena.update(1 / 60, this.camera.position);
      this.puddles.update(this.renderer, this.scene, this.camera, 1 / 60, 1);
      this.composer.render();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // wait until it is really drawn
    };
    /** Shaders built so far are kept even while nothing uses them. */
    const kept = new Set<unknown>();
    const keep = () => {
      for (const p of (this.renderer.info.programs ?? []) as unknown as { usedTimes: number }[]) if (!kept.has(p)) {
        kept.add(p);
        p.usedTimes++;
      }
    };
    this.sun.position.copy(SUN_OFFSET);
    this.sun.target.position.set(0, 0, 0);
    this.sun.target.updateMatrixWorld();
    for (const casting of [0, 1]) {
      await breathe();
      this.newWorld();
      if (casting === 0) ROSTER.forEach((foe, i) => this.spawn(i + 1, foeLoadout(foe, arms[i % arms.length], 0), new THREE.Vector3(i * 1.2 - 2.4, 0, -2), false, 0, new THREE.Vector3(i * 1.2 - 2.4, 0, 5)));
      else CHARACTER_LIST.forEach((c, i) => {
        this.playerCharacter = c.id;
        this.spawn(i + 1, playerLoadout(this.playerCharacter, arms[i]), new THREE.Vector3(i * 1.2 - 1.2, 0, -2), i === 0, 0, new THREE.Vector3(i * 1.2 - 1.2, 0, 5));
      });
      this.playerCharacter = chosen;
      await breathe();
      say('Lighting the torches…');
      draw(0, 1.8, 4);
      keep();
      for (const f of people()) {
        const chest = f.torsoPos(new THREE.Vector3()), t = f.parts.torso;
        f.addBlood(t, chest, 0.05, side, 0.08);
        f.addScratch(t, chest, side, 0.05);
        f.addSpray(chest, 0.05);
        f.addWeaponBlood(chest, 0.1);
        this.fx.blood(chest, side, 30);
        this.fx.sparks(chest, 12);
        this.particles.dust(chest.x, chest.z, 1);
        this.particles.splash(chest.x, chest.z, 1);
      }
      for (let i = 0; i < 70; i++) {
        this.step();
        this.fx.update(STEP, this.fighters);
        this.particles.update(STEP);
        if (i === 6 || i === 69) draw(0, 1.8, 4);
      }
      keep();
      await breathe();
      say('Sharpening the blades…');
      for (const f of people()) {
        for (const k of ['foreR', 'shinL'] as const) f.hack(f.parts[k], 1e4, side);
        f.decapitate();
        this.fx.fountain(f, 1);
      }
      for (let i = 0; i < 8; i++) this.step();
      this.fx.update(STEP, this.fighters);
      draw(0, 1.8, 4);
      keep();
      if (casting === 1) {
        people()[0].setFirstPerson(true);
        draw(0, 1.6, WAITING_Z); // and from inside the pen
        keep();
        people()[0].setFirstPerson(false);
      }
    }
    // The next level down too, in case this machine needs it.
    if (final + 1 < QUALITY.length) {
      await breathe();
      this.setQuality(final + 1);
      draw(0, 1.8, 4);
      keep();
      this.setQuality(final);
      draw(0, 1.8, 4);
      keep();
    }
  }

  // ------------------------------------------------------------------ setup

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
    const shadow = this.sun.shadow;
    shadow.radius = q.soft;
    if (shadow.mapSize.x !== q.shadow) {
      shadow.mapSize.set(q.shadow, q.shadow);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this.resize();
    this.frames.changed();
  }

  /** Step quality down while this machine can't keep up. */
  private watchFrameRate(ms: number) {
    if (this.quality >= QUALITY.length - 1) return;
    // The menu is a heavier view than the fight, and a small judder there does no harm.
    const avg = this.frames.add(ms, this.mode === 'demo');
    if (!avg) return;
    // The change itself costs a few frames: between fights nobody notices, in the middle of one they do.
    if (this.mode === 'play' && !this.roundOver && !this.over && !this.entrance && avg < 30) this.lowerLater = true;
    else this.lowerQuality(avg > 35 ? 2 : 1);
  }

  private lowerQuality(by: number) {
    this.lowerLater = false;
    this.setQuality(Math.min(QUALITY.length - 1, this.quality + by));
    if (this.mode === 'play') saveQuality(this.quality);
  }

  private resize() {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.bloom.setSize(window.innerWidth, window.innerHeight);
    this.puddles.setSize(this.renderer.domElement.width, this.renderer.domElement.height);
    this.motion.setSize(this.renderer.domElement.width, this.renderer.domElement.height);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  private updateMenuLabels() {
    const c = CHARACTER_LIST[this.charIdx];
    const w = WEAPON_LIST[this.weapIdx];
    this.playerCharacter = c.id;
    this.playerWeapon = WEAPONS[w.id];
    const picked: Record<Tab, string> = { fighter: String(this.charIdx), weapon: String(this.weapIdx), match: this.match.id, map: this.map.id };
    for (const tab of TABS) {
      const row = $(`tab-${tab}`), open = tab === this.tab;
      row.ariaSelected = String(open);
      $(`cards-${tab}`).classList.toggle('hidden', !open);
      for (const b of document.querySelectorAll<HTMLElement>(`[data-${tab}]`)) {
        const on = b.dataset[tab] === picked[tab];
        b.ariaPressed = String(on);
        if (on) row.querySelector('b')!.textContent = b.textContent;
      }
    }
    $('pickDesc').textContent = { fighter: c, weapon: w, match: this.match, map: this.map }[this.tab].desc;
  }

  /** Make the place look like the chosen map. */
  private showMap() {
    this.arena.show(this.map);
    this.particles.dustTint = this.map.dust;
    this.particles.flakes.visible = this.map.snow > 0;
  }

  /** Pick a match or a map, and look at it from inside the ring. */
  private async pickFight(match: Match, map: (typeof MAPS)[number]) {
    this.sfx.ensure();
    if (map !== this.map) {
      this.map = map;
      save('map', map.id);
      this.showMap();
    }
    this.match = match;
    save('match', match.id);
    this.view = 'ring';
    this.updateMenuLabels();
    this.frames.restart();
    await this.gather(match);
    if (this.mode === 'demo' && this.view === 'ring' && this.match === match) this.startDemo();
  }

  /** Open one of the menu's rows, and look at what it is about: your own man in the pen, or the ring. */
  private openTab(tab: Tab) {
    this.tab = tab;
    this.updateMenuLabels();
    const view = tab === 'match' || tab === 'map' ? 'ring' : 'pen';
    if (view === this.view) return;
    if (view === 'ring') void this.pickFight(this.match, this.map);
    else {
      this.view = view;
      if (this.mode === 'demo') this.startDemo();
    }
  }

  private bindUi() {
    this.updateMenuLabels();
    const choose = (fighter: number, weapon: number) => {
      this.sfx.ensure();
      if (fighter === this.charIdx && weapon === this.weapIdx && this.view === 'pen') return;
      this.view = 'pen';
      this.charIdx = fighter;
      this.weapIdx = weapon;
      this.updateMenuLabels();
      if (this.mode === 'demo') this.startDemo();
    };
    for (const b of document.querySelectorAll<HTMLElement>('[data-weapon]')) b.addEventListener('click', () => choose(this.charIdx, Number(b.dataset.weapon)));
    for (const b of document.querySelectorAll<HTMLElement>('[data-fighter]')) b.addEventListener('click', () => choose(Number(b.dataset.fighter), this.weapIdx));
    for (const b of document.querySelectorAll<HTMLElement>('[data-match]')) b.addEventListener('click', () => this.pickFight(MATCHES.find((m) => m.id === b.dataset.match)!, this.map));
    for (const b of document.querySelectorAll<HTMLElement>('[data-map]')) b.addEventListener('click', () => this.pickFight(this.match, MAPS.find((m) => m.id === b.dataset.map)!));
    for (const tab of TABS) $(`tab-${tab}`).addEventListener('click', () => this.openTab(tab));
    /** The next row down, or the next picture along. */
    const nextTab = (by: number) => {
      const tab = TABS[(TABS.indexOf(this.tab) + by + TABS.length) % TABS.length];
      if (document.activeElement?.role === 'tab') $(`tab-${tab}`).focus();
      this.openTab(tab);
    };
    const nextCard = (by: number) => {
      const cards = [...$(`cards-${this.tab}`).querySelectorAll('button')];
      cards[(cards.findIndex((b) => b.ariaPressed === 'true') + by + cards.length) % cards.length].click();
    };
    const keys = $('keys') as HTMLDialogElement;
    $('showKeys').addEventListener('click', () => keys.showModal());
    $('hideKeys').addEventListener('click', () => keys.close());
    window.addEventListener('keydown', (e) => {
      if (this.mode !== 'demo' || keys.open || !document.getElementById('loading')?.classList.contains('hidden')) return;
      if (e.code === 'ArrowLeft') nextCard(-1);
      else if (e.code === 'ArrowRight') nextCard(1);
      else if (e.code === 'ArrowUp') nextTab(-1);
      else if (e.code === 'ArrowDown') nextTab(1);
      else if (e.code === 'Enter' && (!(e.target instanceof HTMLButtonElement) || e.target.ariaPressed === 'true' || e.target.ariaSelected === 'true')) $('startFight').click();
      else return;
      e.preventDefault();
      // Or the key press that starts the fight would also skip the entrance.
      e.stopImmediatePropagation();
    });
    $('startFight').addEventListener('click', async () => {
      this.sfx.ensure();
      const match = this.match;
      await this.gather(match); // at once, unless an animal is still being made
      if (this.mode !== 'demo' || this.match !== match) return;
      this.startGame(this.playerWeapon, true);
      this.input.requestLock();
    });
    const menu = $('menu');
    menu.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'demo') return;
      if ((e.target as HTMLElement).closest('button, .panel, .shelf, dialog')) return;
      this.dragging = true;
      this.dragX = e.clientX;
      menu.classList.add('dragging');
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging || this.mode !== 'demo') return;
      if (this.view === 'pen') this.previewAngle -= (e.clientX - this.dragX) * 0.01;
      else this.ringAngle -= (e.clientX - this.dragX) * 0.006;
      this.dragX = e.clientX;
    });
    const stopDrag = () => {
      if (!this.dragging) return;
      this.dragging = false;
      menu.classList.remove('dragging');
    };
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    $('pause').addEventListener('click', () => {
      this.setPaused(false);
      if (!this.over) this.input.requestLock();
    });
    $('resumeBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setPaused(false);
      this.input.requestLock();
    });
    $('restartBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.restart();
    });
    $('toMenu').addEventListener('click', (e) => {
      e.stopPropagation();
      this.toMenu();
    });
    $('banner').addEventListener('click', () => this.tryRestart());
    $('deathMenuBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.toMenu();
    });
    this.renderer.domElement.addEventListener('mousedown', () => {
      this.sfx.ensure();
      if (this.mode !== 'play' || this.paused) return;
      if (this.over) this.tryRestart();
      else if (this.entrance) this.startGame(this.playerWeapon);
      if (!this.over && !this.input.locked) this.input.requestLock();
    });
    window.addEventListener('keydown', (e) => {
      if (this.mode !== 'play') return;
      if (this.entrance && !this.paused && !e.repeat && (e.code === 'Space' || e.code === 'Enter')) this.startGame(this.playerWeapon);
      else if (e.code === 'KeyR') this.restart();
      else if (e.code === 'KeyE' && !e.repeat && !this.over && !this.paused && !this.entrance) {
        const from = this.lootable();
        if (from) this.player!.takeWeapon(from);
      }
      else if (e.code === 'Enter' && this.over && !(e.target instanceof HTMLButtonElement)) this.tryRestart();
      else if (e.code === 'KeyV' && !e.repeat && !this.over) {
        this.cameraView = this.cameraView === 'tpp' ? 'fpp' : 'tpp';
        if (!this.roundOver && !this.entrance) {
          this.hud.showBanner(this.cameraView === 'fpp' ? 'First person' : 'Third person', 'Press V to switch view');
          this.bannerTimer = 0.9;
        }
      } else if (e.code === 'KeyP' && !this.over) {
        this.setPaused(!this.paused);
        // Free the cursor while paused so the pause menu is clickable.
        if (this.paused) this.input.exitLock();
        else this.input.requestLock();
      } else if (e.code === 'Escape') {
        this.setPaused(!this.paused);
        if (!this.paused && !this.over) this.input.requestLock();
      }
    });
    this.input.onLockChange = (locked) => {
      if (this.mode === 'play' && !this.over) {
        if (!locked && this.wasLocked) this.setPaused(true);
        if (locked) this.setPaused(false);
      }
      this.wasLocked = locked;
    };
  }

  private setPaused(v: boolean) {
    this.paused = v;
    $('pause').classList.toggle('hidden', !v);
    $('resumeBtn').classList.toggle('hidden', this.over);
    if (v) {
      this.sfx.whoosh(0);
      this.sfx.hush();
    }
  }

  private newWorld() {
    for (const f of this.fighters) f.removeVisuals();
    this.fighters = [];
    this.ais = [];
    this.corpses = [];
    this.player = null;
    this.enemy = null;
    this.foes = [];
    this.registry.clear();
    this.cooldowns.clear();
    this.fx.clear();
    this.particles.clear();
    this.events?.free();
    this.world?.free();
    this.acc = 0;
    this.slowmo = 0;
    this.timeScale = 1;

    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = STEP;
    world.numSolverIterations = 8;
    const g = groups(GROUND_BIT, 0xffff);
    const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.createCollider(RAPIER.ColliderDesc.cuboid(60, 0.5, 60).setTranslation(0, -0.5, 0).setFriction(0.9).setCollisionGroups(g), fixed);
    // Invisible wall along the palisade.
    const n = 36;
    this.gateWalls = [[], []];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a - Math.PI / 2);
      const wall = world.createCollider(
        RAPIER.ColliderDesc.cuboid(((ARENA_R + 0.3) * Math.PI) / n * 1.15, 1.6, 0.2)
          .setTranslation(Math.cos(a) * (ARENA_R + 0.3), 1.6, Math.sin(a) * (ARENA_R + 0.3))
          .setRotation(q)
          .setCollisionGroups(groups(WALL_BIT, 0xffff)),
        fixed,
      );
      if (Math.abs(i - n / 4) < 2) this.gateWalls[0].push(wall);
      if (Math.abs(i - (n * 3) / 4) < 2) this.gateWalls[1].push(wall);
    }
    this.arriving = -1;
    for (const gate of this.arena.gates) gate.snap(0);
    this.world = world;
    this.events = new RAPIER.EventQueue(true);
  }

  private spawn(slot: number, loadout: Loadout, pos: THREE.Vector3, isPlayer: boolean, skill = 0.5, facing = new THREE.Vector3()) {
    const yaw = Math.atan2(-(facing.x - pos.x), -(facing.z - pos.z));
    const f = new Fighter(this.world!, this.scene, this.registry, slot, loadout, pos, yaw, isPlayer);
    this.fighters.push(f);
    if (!isPlayer) this.ais.push(new AIController(f, skill));
    f.onPull = (point, dir) => this.fx.blood(point, dir.clone().negate(), 14);
    f.onTake = (from) => {
      const at = this.placeOf(f.gripPos(new THREE.Vector3()));
      if (f.weapon.def.id === 'longsword') this.sfx.scrape(0.7, at);
      else this.sfx.clash('wood', 'wood', 0.12, at);
      if (f === this.player) this.hud.caption(f.weapon.def.name, `Taken from the ${from.name.toLowerCase()}`);
    };
    f.onStep = (x, z, force) => {
      this.kickUp(x, z, force * 0.5);
      if (this.mode === 'play') this.sfx.step(isPlayer ? 0.5 + 0.5 * force : 0.3);
    };
    this.scene.traverse((o) => { if (o.castShadow) o.layers.enable(SIMPLE_LAYER); });
    return f;
  }

  private spawnBeast(slot: number, kind: BeastKind, pos: THREE.Vector3, facing: THREE.Vector3, skill: number) {
    const b = new Beast(this.world!, this.scene, this.registry, slot, kind, pos, Math.atan2(pos.x - facing.x, pos.z - facing.z));
    this.fighters.push(b);
    this.ais.push(new BeastMind(b, skill));
    b.onCry = (cry, power) => {
      if (this.mode !== 'play' && this.view !== 'ring') return;
      if (this.mode === 'play' && cry === 'roar' && kind !== 'wolf') this.shake = Math.min(1, this.shake + 0.22); // felt as much as heard
      this.sfx.cry(kind, cry, power, this.placeOf(b.headPos(new THREE.Vector3())));
    };
    b.onStep = (x, z, force) => {
      this.kickUp(x, z, force * 0.5);
      if (this.mode === 'play' && force > 0.25) this.sfx.step(force * 0.5);
    };
    b.onStrike = (how, victim, part, point, dir, power) => this.onMaul(b, how, victim, part, point, dir, power);
    return b;
  }

  /** Something hit the ground: a splash in a puddle, dust anywhere else. */
  private kickUp(x: number, z: number, force: number) {
    if (this.puddles.depthAt(x, z) > 0.3) this.particles.splash(x, z, force);
    else this.particles.dust(x, z, force);
  }

  private readyFace(i: number) {
    faceFor({ ...LOOKS.get(ROSTER[i])!, armor: ROSTER[i].armor });
    this.readied = Math.max(this.readied, i + 1);
    this.frames.restart();
  }

  /** Animals are sculpted in the background, the first time they are asked for. */
  private readonly gather = (match: Match) => Promise.all(match.rounds.flat().map((o) => 'beast' in o && readyBeast(o.beast).then(() => this.sfx.prepareVoice(o.beast))));

  private removeFighter(f: Being) {
    for (const o of this.fighters) o.forget(f);
    f.dispose();
    this.fighters = this.fighters.filter((x) => x !== f);
    this.ais = this.ais.filter((a) => a.fighter !== f);
  }

  private startDemo() {
    this.mode = 'demo';
    this.over = false;
    this.roundOver = false;
    this.setPaused(false);
    this.newWorld();
    this.entrance = null;
    this.hud.cinema(false);
    const ring = this.view === 'ring';
    // Waiting in the pen, back to the gate; or out in the ring, facing whoever it is to be.
    this.spawn(0, playerLoadout(this.playerCharacter, this.playerWeapon), ring ? new THREE.Vector3(0, 0, 1.9) : new THREE.Vector3(0, 0, WAITING_Z), true, 0, ring ? new THREE.Vector3(0, 0, -2) : new THREE.Vector3(-0.9, 0, WAITING_Z + 3));
    if (ring) {
      const who = this.match.rounds[0], at = new THREE.Vector3(0, 0, 1.9);
      who.forEach((o, i) => {
        const pos = new THREE.Vector3(who.length > 1 ? (i % 2 ? 0.75 : -0.65) : 0, 0, -1.4 - 0.3 * i);
        if ('beast' in o) this.spawnBeast(i + 1, o.beast, pos, at, 0.5).awake = true;
        else this.spawn(i + 1, foeLoadout(o.foe, Object.values(WEAPONS)[i % 3], 0), pos, false, 0, at);
      });
      this.nextRoar = 0.9;
    }
    for (const x of this.fighters) {
      x.input.handX = 0.26;
      x.input.handY = -0.4;
    }
  }

  /** `entrance`: walk out of the pen first. Otherwise the two of you are already squared up. */
  private startGame(weapon: WeaponDef, entrance = false) {
    this.playerWeapon = weapon;
    this.mode = 'play';
    this.over = false;
    this.roundOver = false;
    this.round = 0;
    this.kills = 0;
    this.setPaused(false);
    this.newWorld();
    this.player = this.spawn(0, playerLoadout(this.playerCharacter, weapon), new THREE.Vector3(0, 0, entrance ? WAITING_Z : 3.3), true);
    this.playerHand.set(0.05, -0.1);
    this.nextRound(entrance ? -13.4 : -3.3);
    $('menu').classList.add('hidden');
    this.hud.hideBanner();
    this.hud.show(!entrance);
    this.hud.cinema(entrance);
    this.hud.fadeIn();
    this.entrance = entrance ? new Entrance({ player: this.player, enemy: this.enemy!, others: this.foes.slice(1), arena: this.arena, hud: this.hud, sfx: this.sfx }) : null;
    this.setGateWalls(!entrance);
    this.frames.restart();
    if (!entrance) {
      this.camPos.set(0.85, 1.9, 5.7);
      this.camLook.set(0.1, 1.3, 1.5);
      this.camera.fov = 62;
      this.camera.updateProjectionMatrix();
      this.crowd.excite(0.8);
    }
  }

  private setGateWalls(on: boolean) {
    for (const w of this.gateWalls.flat()) w.setEnabled(on);
  }

  private restart() {
    this.hud.hideBanner();
    this.startGame(this.playerWeapon);
    this.input.requestLock();
  }

  /** Restart from the death screen: click anywhere, the button, or Enter. */
  private tryRestart() {
    if (this.over && !this.paused && performance.now() - this.diedAt > RESTART_DELAY) this.restart();
  }

  private toMenu() {
    this.input.exitLock();
    this.hud.show(false);
    this.hud.hideBanner();
    $('menu').classList.remove('hidden');
    this.startDemo();
  }

  /** Who comes next, and how much stronger than usual. */
  private get wave(): { who: Opponent[]; extra: number } {
    const all = this.match.rounds, i = Math.max(1, this.round);
    return { who: all[Math.min(i - 1, all.length - 1)], extra: Math.max(0, i - all.length) };
  }

  /** `z`: where to put the first challengers. Later ones come in by the gate. */
  private nextRound(z = 0) {
    const player = this.player!;
    this.round++;
    this.corpses.push(...this.foes);
    this.foes = [];
    this.enemy = null;
    const { who, extra } = this.wave;
    // Only so many bodies can lie about, and each needs a place of its own.
    while (this.corpses.length > Math.min(3, 6 - who.length)) this.removeFighter(this.corpses.shift()!);
    const pp = player.pelvisPos(new THREE.Vector3());
    pp.y = 0;
    // Whichever gate is nearer, unless you are standing right in front of it.
    const near = pp.z > 0 ? 0 : 1, by = Math.abs(pp.z) > 5 ? 1 - near : near, side = by ? -1 : 1;
    let slot = (this.round - 1) % 6;
    who.forEach((o, i) => {
      do slot = (slot % 6) + 1; while (this.fighters.some((f) => f.slot === slot));
      const wide = who.length > 1 ? (i % 2 ? 0.75 : -0.75) : 0, deep = 1.2 * (i >> 1) + (i % 2) * 0.5;
      const pos = z > -5 && z ? new THREE.Vector3(wide * 1.6, 0, z - deep) : new THREE.Vector3(wide, 0, z ? z - deep : side * (14.9 + deep));
      const beast = 'beast' in o;
      if (beast && z > -5 && z) pos.z -= 1.2;
      this.foes.push(beast
        ? this.spawnBeast(slot, o.beast, pos, pp, 0.6)
        : this.spawn(slot, foeLoadout(o.foe, pick(Object.values(WEAPONS)), extra), pos, false, o.foe.skill + extra * 0.03, pp));
    });
    const first = (this.enemy = this.foes[0]);
    if (this.round > 1) {
      player.hp = Math.min(player.maxHp, player.hp + 35);
      player.bleed = 0;
    }
    this.roundOver = false;
    if (this.round > 1) {
      this.unveil = this.foes.flatMap((f) => f.hidePieces());
      this.arriving = by;
      this.arena.gates[by].open = 1;
      // Open to the challengers only: bits 1 and 2 are the player's body and weapon.
      for (const w of this.gateWalls[by]) w.setCollisionGroups(groups(WALL_BIT, 0b110));
      this.sfx.winch(1.5);
      this.hud.caption(this.foes.length > 1 ? this.match.name : 'foe' in who[0] ? who[0].foe.title : first.name, `Round ${this.round}${first.beast || this.foes.length > 1 ? '' : `, ${first.weapon.def.name}`}`);
      this.crowd.react('enter', 1, 'enemy');
    }
  }

  /** Bring new challengers straight through the gateway before they are free to fight. */
  private walkIn() {
    const gate = this.arena.gates[this.arriving];
    if (!gate) return;
    const side = Math.sign(gate.z);
    let outside = false;
    for (const e of this.foes) {
      const at = e.pelvisPos(new THREE.Vector3());
      if (at.z * side < ARENA_R - (e.beast ? 2.2 : 1.4) || e.dead) continue;
      outside = true;
      if (e.beast) e.awake = false;
      const way = new THREE.Vector3(-at.x * (this.foes.length > 1 ? 0.3 : 1.5), 0, -side * 2).normalize().applyQuaternion(e.qYaw.clone().invert());
      e.input.moveX = way.x;
      e.input.moveZ = gate.raised > 0.7 ? -way.z : 0;
      if (gate.raised <= 0.7) e.input.moveX = 0;
      e.input.sprint = false;
    }
    if (outside) return;
    gate.open = 0;
    for (const w of this.gateWalls[this.arriving]) w.setCollisionGroups(groups(WALL_BIT, 0xffff));
    this.arriving = -1;
  }

  // ------------------------------------------------------------------ loop

  private unveil: THREE.Object3D[] = [];

  private readonly frame = () => {
    const now = performance.now();
    for (let i = 0; i < 2 && this.unveil.length; i++) this.unveil.pop()!.visible = true;
    this.watchFrameRate(now - this.last);
    const dt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;

    if (this.world && !this.paused) {
      if (this.entrance) {
        this.input.consume();
        if (!this.entrance.update(dt)) {
          this.entrance = null;
          this.hud.cinema(false);
          this.hud.show(true);
          this.setGateWalls(true);
          this.arena.gates[1].open = 0;
          this.crowd.excite(1.2);
        }
      } else if (this.mode === 'demo') {
        this.input.consume();
        this.animateShowcase(now / 1000, dt);
        // Sculpt the opponents' faces one at a time while the player is in the menu.
        this.idle += dt;
        if (this.idle > 1.2 && this.readied < ROSTER.length) {
          this.idle = 0;
          this.readyFace(this.readied);
        }
      } else {
        this.controlPlayer();
        // Scaled time: the AI slows down with the physics during slow motion.
        for (const ai of this.ais) ai.update(dt * this.timeScale, this.targetOf(ai.fighter));
        if (this.arriving >= 0) this.walkIn();
      }
      if (this.slowmo > 0) {
        this.slowmo -= dt;
        this.timeScale += (0.45 - this.timeScale) * expDamp(14, dt);
      } else this.timeScale = Math.min(1, this.timeScale + dt * 2);
      this.acc += dt * this.timeScale;
      let steps = 0;
      while (this.acc >= STEP && steps < 8) {
        this.acc -= STEP;
        steps++;
        this.step();
      }
      if (steps >= 8) this.acc = 0;
      this.fx.update(dt * this.timeScale, this.fighters);
      for (const f of this.fighters) {
        const at = f.pelvisPos(this.projV);
        if (at.y > 0.6) this.landed.delete(f);
        else if (at.y < 0.3 && !this.landed.has(f)) {
          this.landed.add(f);
          if (!f.dead && this.mode === 'play') this.crowd.react('down', 1, f.isPlayer ? 'enemy' : 'player');
          if (this.mode === 'play') this.sfx.fall(f.beast ? 0 : f.loadout.armor.torso, this.placeOf(at.clone()));
          for (let i = 0; i < 3; i++) this.kickUp(at.x + rand(-0.35, 0.35), at.z + rand(-0.35, 0.35), 1);
        }
      }
      for (const gate of this.arena.gates) {
        if (!gate.update(dt)) continue;
        this.sfx.thud(0.8);
        for (let x = -1; x <= 1; x += 0.4) this.particles.dust(x, gate.z, 0.8);
      }
      this.particles.update(dt * this.timeScale);
      this.fog.tick(dt * this.timeScale);
      this.updateRules(dt);
    } else this.input.consume();

    const alpha = clamp(this.acc / STEP, 0, 1);
    for (const f of this.fighters) {
      f.sync(alpha);
      f.updateStains(this.paused ? 0 : dt * this.timeScale);
    }
    if (!this.paused) {
      this.watchFight();
      this.crowd.update(dt);
      this.sfx.crowd(this.crowd.energy, this.arena.indoor.value * (1 - 0.7 * this.arena.gates[0].raised));
    }
    this.updateCamera(dt);
    this.arena.update(this.paused ? 0 : dt, this.camPos);
    if (this.mode === 'play' && this.player) {
      this.hud.update(this.player, this.enemy, this.match.once ? 0 : this.round, this.kills, this.playerHand, this.player.input.thrust);
      const loot = this.over || this.entrance ? null : this.lootable();
      const w = this.player.weapon.def;
      if (this.player.canFinish && !this.over) this.hud.offer('Right-click', w.hasPoint ? 'Stab down' : 'Smash down');
      else this.hud.offer('E', loot ? `Take the ${loot.weapon.def.name.toLowerCase()}` : null);
      this.sfx.whoosh(!this.paused && this.player.weapon.held ? this.player.weapon.tipSpeed : 0);
    }
    this.gradeTime.value = now / 1000;
    this.particles.setView(this.composer.renderTarget1.height, this.camera.fov);
    this.puddles.update(this.renderer, this.scene, this.camera, dt, QUALITY[this.quality].mirror);
    this.motion.update(this.renderer, this.fighters, dt);
    this.composer.render();
  };

  private animateShowcase(t: number, dt: number) {
    // Weapon down, shifting their grip, breathing.
    this.fighters.forEach((f, i) => {
      f.input.handX = 0.26 + Math.sin(t * 0.7 + i * 2) * 0.03;
      f.input.handY = -0.4 + Math.sin(t * 1.9 + i * 2) * 0.025;
      f.input.thrust = false;
    });
    if (this.view === 'pen') return;
    this.nextRoar -= dt;
    if (this.nextRoar > 0) return;
    this.nextRoar = rand(7, 11);
    const beasts = this.fighters.filter((f) => f.beast);
    if (beasts.length) pick(beasts).begin('roar', this.fighters[0], 1);
  }

  private controlPlayer() {
    const { dx, dy } = this.input.consume();
    const p = this.player;
    if (this.mode !== 'play' || !p) return;
    const k = this.input;
    if (k.locked) {
      this.playerHand.x += dx * SENS;
      this.playerHand.y -= dy * SENS;
    } else if (k.mouseSeen) {
      this.playerHand.set((k.absX - 0.5) * 1.6, (0.55 - k.absY) * 1.4);
    }
    this.playerHand.x = clamp(this.playerHand.x, -HAND_X, HAND_X);
    this.playerHand.y = clamp(this.playerHand.y, HAND_BOTTOM, HAND_TOP);
    const active = !this.over && !p.dead;
    p.input.handX = this.playerHand.x;
    p.input.handY = this.playerHand.y;
    p.input.moveX = active ? Number(k.down('KeyD')) - Number(k.down('KeyA')) : 0;
    p.input.moveZ = active ? Number(k.down('KeyW')) - Number(k.down('KeyS')) : 0;
    p.input.sprint = k.down('ShiftLeft') || k.down('ShiftRight');
    p.input.thrust = active && k.rmb;
    p.input.jump = active && k.down('Space');
    p.input.crouch = active && k.down('KeyC');
    p.input.swing = active && k.lmb;
  }

  /** The dead fighter whose weapon lies nearest the player, if one is in reach. */
  private lootable(): Fighter | null {
    let best: Fighter | null = null, near = 1.9;
    for (const f of this.fighters) {
      if (f.beast) continue;
      const d = f.isPlayer ? Infinity : this.player!.toWeaponOf(f);
      if (d < near) {
        near = d;
        best = f;
      }
    }
    return best;
  }

  private targetOf(f: Being): Being | null {
    if (f.dead) return null;
    let best: Being | null = null;
    let bd = Infinity;
    for (const o of this.fighters) {
      if (o === f || o.dead || (!o.isPlayer && !f.isPlayer)) continue;
      // Among several, you stay turned to the one you were facing unless another comes clearly nearer.
      const d = f.distanceTo(o) - (f.isPlayer && o === this.enemy ? 0.7 : 0);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  private step() {
    const world = this.world!;
    const events = this.events!;
    for (const f of this.fighters) f.preStep(STEP, this.targetOf(f));
    world.step(events);
    events.drainCollisionEvents((h1, h2, started) => {
      if (started) this.onCollision(h1, h2);
    });
    for (const [k, v] of this.cooldowns) {
      if (v <= STEP) this.cooldowns.delete(k);
      else this.cooldowns.set(k, v - STEP);
    }
  }

  /** Tell the crowd where to look. */
  private watchFight() {
    const c = this.crowd, p = this.player, e = this.enemy, to = new THREE.Vector3(), at = new THREE.Vector3();
    if (this.mode === 'demo') to.y = 1;
    else if (this.arriving >= 0 && e) e.pelvisPos(to); // the gate, and who comes through it
    else for (const f of this.fighters) to.addScaledVector(f.pelvisPos(at), 1 / this.fighters.length);
    c.focus.lerp(to, 0.08);
    c.fighting = this.mode === 'play' && !this.entrance && this.arriving < 0 && !!p && !!e && !p.dead && !e.dead;
  }

  private updateRules(dt: number) {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.hud.hideBanner();
    }
    if (this.mode === 'play') {
      const p = this.player!;
      if (this.foes.length > 1 && !p.dead) this.enemy = this.targetOf(p) ?? this.enemy;
      const e = this.enemy;
      if (p.dead && !this.over) {
        this.over = true;
        this.diedAt = performance.now();
        this.bannerTimer = -1;
        this.hud.showBanner('You died', this.match.once ? `The ${e!.name.toLowerCase()} is still standing. Click anywhere or press R to fight again.` : `Round ${this.round}, ${this.kills} ${this.kills === 1 ? 'kill' : 'kills'}. Click anywhere or press R to fight again.`, true);
        this.input.exitLock();
      } else if (e && this.foes.every((f) => f.dead) && !this.roundOver && !this.over) {
        this.roundOver = true;
        if (this.match.once) p.bleed = 0; // you do not bleed to death after winning
        if (this.lowerLater) this.lowerQuality(1);
        this.nextRoundTimer = this.match.once ? 3.4 : 5; // time to take what they dropped
        if (this.match === MATCHES[0] && this.round < ROSTER.length && this.round >= this.readied) this.readyFace(this.round);
        this.hud.showBanner('Victory', this.foes.length > 1 ? 'Not one of them is left standing.' : e.beast ? `The ${e.name.toLowerCase()} is dead.` : `The ${e.name.toLowerCase()} has fallen. Walk to their ${e.weapon.def.name.toLowerCase()} and press E to take it.`);
        this.bannerTimer = 3.2;
      }
      if (this.roundOver && !this.over) {
        this.nextRoundTimer -= dt;
        if (this.nextRoundTimer > 0) return;
        if (this.match.once) { // that was the whole match
          this.over = true;
          this.diedAt = performance.now();
          this.hud.showBanner('You won', `The ${e!.name.toLowerCase()} is dead. Click anywhere or press R to fight again.`, true);
          this.input.exitLock();
        } else this.nextRound();
      }
    }
  }

  private updateCamera(dt: number) {
    const focus = new THREE.Vector3();
    const wantFpp = this.mode === 'play' && this.cameraView === 'fpp' && !this.entrance && !!this.player && !this.player.dead;
    this.player?.setFirstPerson(wantFpp);
    const targetFov = this.mode === 'demo' ? 44 : (wantFpp ? 74 : 62) + 9 * clamp(((this.player?.pace ?? 0) - 2) / 2.2, 0, 1);
    if (this.entrance) {
      this.camera.fov = this.entrance.camera(this.camPos, this.camLook);
      this.camera.updateProjectionMatrix();
    } else if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * expDamp(6, dt);
      this.camera.updateProjectionMatrix();
    }
    if (this.mode === 'play' && this.player) {
      const p = this.player;
      const pp = p.pelvisPos(new THREE.Vector3());
      if (this.entrance) {
        // Shadows are sharpest round whatever the shot is about.
        focus.copy(this.camLook).setY(0.9).lerp(pp, 0.35);
      } else if (wantFpp) {
        const tp = p.torsoPos(new THREE.Vector3());
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(p.qView);
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(p.qView);
        // Anchor eye to torso (not the jittery head body) so FPP footwork stays rock-steady.
        const eyeY = Math.max(pp.y, 0.55) + 0.74 * p.height;
        const want = new THREE.Vector3(tp.x, eyeY, tp.z).addScaledVector(fwd, 0.05 + 0.17 * p.overFoe);
        const look = want.clone()
          .addScaledVector(fwd, 3.0)
          .addScaledVector(right, this.playerHand.x * 0.45)
          .add(new THREE.Vector3(0, -0.16 + this.playerHand.y * 0.35 - 3.6 * p.overFoe, 0));
        this.camPos.lerp(want, expDamp(45, dt));
        this.camLook.lerp(look, expDamp(38, dt));
        focus.copy(pp);
      } else {
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(p.qView);
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(p.qView);
        // Over the right shoulder, so the opponent is never hidden behind your own body. Animals are lower: further round, and from higher up.
        const past = (this.lookPast += ((this.enemy?.beast ? 1 : 0) - this.lookPast) * expDamp(3, dt));
        const want = pp.clone().addScaledVector(fwd, -2.4 + 1.6 * p.overFoe).addScaledVector(right, 0.85 + 0.55 * past + (1.0 - 0.55 * past) * p.overFoe);
        want.y = Math.max(pp.y, 0.6) + 1.0 + 0.1 * p.overFoe + 0.4 * past;
        // Never out among the crowd.
        const out = Math.hypot(want.x, want.z) / (ARENA_R - 0.15);
        if (out > 1) {
          want.x /= out;
          want.z /= out;
          want.y += Math.min(0.5, (out - 1) * 3);
        }
        const look = pp.clone().addScaledVector(fwd, 1.8).addScaledVector(right, 0.1 + 0.15 * past);
        look.y = Math.max(pp.y, 0.5) + 0.4 - 0.3 * past;
        // Standing over someone, step round to the side so that both can be seen.
        if (p.overFoe > 0.01) look.lerp(p.overSpot.clone().lerp(pp, 0.4).setY(0.62), p.overFoe);
        this.camPos.lerp(want, expDamp(6, dt));
        this.camLook.lerp(look, expDamp(8, dt));
        focus.copy(pp);
      }
    } else {
      const f = this.fighters[0];
      if (f) focus.copy(f.pelvisPos(new THREE.Vector3()));
      focus.y = 0;
      const ring = this.view === 'ring';
      const a = ring ? 0.8 + 0.3 * Math.sin(this.last * 0.00016) + this.ringAngle : this.previewAngle;
      const r = ring ? 6.6 : 2.95;
      // Keep the fighter framed on the right half of the screen, above the pictures, at every angle.
      const rightX = Math.cos(a);
      const rightZ = -Math.sin(a);
      const offset = (ring ? -0.9 : -0.4) * this.camera.aspect;
      const stand = ring ? 0 : WAITING_Z;
      const want = new THREE.Vector3(Math.sin(a) * r + rightX * offset, ring ? 1.45 : 1.2, stand + Math.cos(a) * r + rightZ * offset);
      const look = new THREE.Vector3(rightX * offset, ring ? 0.3 : 0.86, stand + rightZ * offset);
      if (this.camPos.distanceTo(want) > 5) { // between the pen and the ring: cut, not fly through the gate
        this.camPos.copy(want);
        this.camLook.copy(look);
      }
      this.camPos.lerp(want, expDamp(8, dt));
      this.camLook.lerp(look, expDamp(8, dt));
    }
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const s = this.shake * this.shake * 0.12;
    this.camera.position.copy(this.camPos).add(new THREE.Vector3(rand(-s, s), rand(-s, s), rand(-s, s)));
    this.camera.lookAt(this.camLook);
    // Keep everyone still in the fight sharp; the stands behind them go soft.
    let far = 2.5;
    for (const f of this.fighters) if (!f.dead) far = Math.max(far, f.pelvisPos(this.projV).distanceTo(this.camera.position));
    this.dof.range.x += (Math.min(far, 11) + 2.2 - this.dof.range.x) * expDamp(4, dt);
    this.sun.position.copy(focus).add(SUN_OFFSET);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
  }

  // ------------------------------------------------------------------ combat

  private onCollision(h1: number, h2: number) {
    const a = this.registry.get(h1);
    const b = this.registry.get(h2);
    if (!a || !b) return;
    if (a.kind === 'weapon' && b.kind === 'part') this.onWeaponHit(a, h1, b, h2);
    else if (b.kind === 'weapon' && a.kind === 'part') this.onWeaponHit(b, h2, a, h1);
    else if (a.kind === 'weapon' && b.kind === 'weapon') this.onClash(a, h1, b, h2);
  }

  /** Where a point in the yard is heard from. */
  private placeOf(p: THREE.Vector3): Place {
    const v = p.clone().applyMatrix4(this.camera.matrixWorldInverse), far = v.length();
    return { pan: v.x / Math.max(far, 1), far };
  }

  /** Best available contact point between a weapon collider and something else. */
  private contactPoint(wc: RAPIER.Collider, other: RAPIER.Collider, owner: Fighter, wpart: WeaponPart) {
    const out = { p: null as THREE.Vector3 | null };
    this.world!.contactPair(wc, other, (m) => {
      if (out.p || m.numSolverContacts() === 0) return;
      const c = m.solverContactPoint(0);
      if (c) out.p = new THREE.Vector3(c.x, c.y, c.z);
    });
    if (out.p) return out.p;
    // Fallback: closest point on the weapon part's axis to the other collider.
    const local = owner.weaponLocal(tv(other.translation()), new THREE.Vector3());
    const hl = halfLength(wpart);
    local.set(0, clamp(local.y, wpart.y - hl, wpart.y + hl), 0);
    return owner.weaponToWorld(local, local);
  }

  private onWeaponHit(w: WeaponHit, wh: number, p: PartHit, ph: number) {
    const atk = w.fighter;
    const def = p.fighter;
    const part = p.part;
    if (atk === def || atk.dead || !atk.weapon.held) return;
    const key = atk.slot * 16 + def.slot;
    if (this.cooldowns.has(key)) return;
    const world = this.world!;
    const point = this.contactPoint(world.getCollider(wh), world.getCollider(ph), atk, w.wpart);
    const rel = atk.weaponPointVelocity(point, STEP, new THREE.Vector3()).sub(def.pelvisVelPre);
    const speed = rel.length();
    const down = atk.plunging && def.lowDown;
    if (speed < (atk.input.thrust || down ? 2.2 : 3.2)) return; // resting or sliding against them, not a blow
    this.cooldowns.set(key, 0.32);
    const dir = rel.divideScalar(speed);
    const { type, tier, gap, armorMul, mEff, energy, dmg } = judge(atk, def, part, w.wpart, point, dir, speed, down);
    const sharp = type === 'cut' || type === 'thrust';
    const deflected = sharp && armorMul <= 0.25;
    const wasDead = def.dead;

    const impulse = dir.clone().multiplyScalar(Math.min(mEff * speed * 0.8, 40));
    const balanceDmg = energy * (type === 'blunt' ? 0.55 : 0.3);
    const conscDmg = part.name === 'head' ? dmg * (sharp ? 0.7 : 2) + (type === 'blunt' ? energy * 0.25 : 0) : 0;
    def.receiveHit(part, impulse, point, dmg, sharp && !deflected ? dmg * 0.04 : 0, balanceDmg, conscDmg);

    if (down) {
      if (type === 'thrust' && !deflected) atk.runThrough(def, part, point);
      if (!def.beast && !def.dead && !deflected) def.knockDown(0.9);
    }

    let label = deflected ? 'GLANCE' : gap ? 'GAP!' : LABEL[type];
    if (down && !deflected && !wasDead) label = def.dead ? (type === 'blunt' ? 'CRUSHED' : 'RUN THROUGH') : type === 'thrust' ? 'STAB' : label;
    // Only a hard, clean cut through the neck takes the head off.
    let gore = false;
    if (!def.beast && type === 'cut' && part.name === 'head' && tier <= 1 && dmg > 46 && point.y < part.body.translation().y - 0.03 && !def.decapitated) {
      def.decapitate();
      this.fx.fountain(def, 2.5);
      label = 'BEHEADED';
      gore = true;
    }

    let off: 'arm' | 'leg' | null = null;
    if (type === 'cut' && !def.beast) {
      off = def.hack(part, dmg / (part.dmgMul * armorMul), dir);
      if (off) {
        const left = part.name.endsWith('L');
        this.fx.spurt(def, off === 'arm', off === 'arm' ? +left : +!left, 5);
        this.fx.blood(point, dir, 45);
        gore = true;
        this.slowmo = Math.max(this.slowmo, 0.2);
        label = off === 'arm' ? 'ARM OFF' : 'LEG OFF';
      }
    }

    const intensity = clamp(energy / 120, 0.1, 1);
    if (deflected || (tier >= 2 && !gap)) {
      this.fx.sparks(point, Math.round(6 + intensity * 18));
    }
    if (!deflected) {
      if (sharp) {
        this.fx.blood(point, dir, 6 + dmg * 1.2);
      } else if (dmg > 12) this.fx.blood(point, dir, dmg * 0.4);
    }
    const head = part.name === 'head';
    this.sfx.blow({
      by: type === 'blunt' ? (WOODEN.test(w.wpart.name) ? 'wood' : 'steel') : type,
      on: head && tier ? 'helm' : (['body', 'padding', 'mail', 'plate'] as const)[tier],
      head,
      through: sharp && !deflected,
      off: !!off || label === 'BEHEADED',
      power: intensity,
    }, this.placeOf(point));
    atk.landed(sharp && !deflected, point);
    if (this.mode === 'play' && (atk.isPlayer || def.isPlayer) && (dmg >= 1 || deflected)) {
      const cls = def.isPlayer ? 'hurt' : deflected ? 'weak' : dmg > 30 ? 'big' : '';
      this.hud.popup(`${label} ${Math.round(dmg)}`, point, this.camera, cls);
      this.shake = Math.min(1, this.shake + clamp(dmg / 50, 0.05, 0.4));
    }
    // Gore that stays: blood on the wound and on the weapon that made it.
    if (sharp || dmg > 12) {
      const hard = Math.min(dmg, 45) / 45;
      // A blade leaves its mark where the plane it swings in meets the skin.
      const swing = new THREE.Vector3().crossVectors(atk.weaponAxis(1, new THREE.Vector3()), dir);
      const away = point.clone().sub(tv(part.body.translation())).setY(0).normalize();
      const line = type === 'cut' ? swing.cross(away).normalize() : null;
      if (deflected) {
        if (line) def.addScratch(part, point, line, 0.03 + Math.min(energy / 200, 1) * 0.06);
      } else {
        def.addBlood(part, point, (type === 'blunt' ? 0.024 : 0.03) + hard * 0.045, line, line ? 0.045 + hard * 0.085 : type === 'thrust' ? 0.011 : 0);
        atk.addWeaponBlood(point, 0.05 + hard * 0.1);
      }
      if (!deflected && sharp && dmg > 16) atk.addSpray(point, 0.05 + hard * 0.05);
    }
    const well = def.isPlayer ? 'enemy' : 'player';
    if (gore) this.crowd.react('gore', 1, well);
    if (!wasDead && def.dead) {
      if (!def.isPlayer) this.kills++;
      this.slowmo = 0.45;
      this.crowd.react('kill', 1, well);
    } else if (!gore && !wasDead) this.crowd.react(deflected ? 'clash' : 'hit', clamp(dmg / 45, 0.05, 1), well);
  }

  /** Claws or teeth in somebody. */
  private onMaul(by: Beast, how: MaulKind, victim: Being, part: Part, point: THREE.Vector3, dir: THREE.Vector3, power: number) {
    if (victim.beast) return;
    const wasDead = victim.dead, { dmg, push, balance, consc, bleed } = maul(how, by.nature, part, power);
    victim.receiveHit(part, dir.clone().multiplyScalar(push), point, dmg, bleed, balance, consc);
    const tier = part.armor, hard = Math.min(dmg, 40) / 40, head = part.name === 'head';
    if (tier >= 2) this.fx.sparks(point, 8);
    this.fx.blood(point, dir, dmg * (tier >= 2 ? 0.5 : 1.3));
    this.sfx.blow({ by: how === 'bite' ? 'thrust' : how === 'claw' ? 'cut' : 'steel', on: head && tier ? 'helm' : (['body', 'padding', 'mail', 'plate'] as const)[tier], head, through: tier < 3 && how !== 'pounce', off: false, power: clamp(dmg / 26, 0.25, 1) }, this.placeOf(point));
    if (how === 'claw') { // four furrows side by side
      const across = new THREE.Vector3(-dir.z, 0, dir.x), line = dir.clone().addScaledVector(across, -dir.dot(across)).setY(-0.55).normalize();
      const apart = new THREE.Vector3().crossVectors(line, point.clone().sub(tv(part.body.translation())).setY(0).normalize()).normalize();
      for (let i = 0; i < 4; i++) {
        const at = point.clone().addScaledVector(apart, (i - 1.5) * 0.026);
        if (tier >= 3) victim.addScratch(part, at, line, 0.09);
        else victim.addBlood(part, at, 0.015 + hard * 0.012, line, 0.05 + hard * 0.035);
      }
    } else if (how === 'bite') {
      for (const s of [-1, 1]) victim.addBlood(part, point.clone().add(new THREE.Vector3(-dir.z * 0.03 * s, 0.02 * s, dir.x * 0.03 * s)), 0.03 + hard * 0.02, null, 0.012);
      if (tier < 3) by.bloodyJaws();
    }
    if (this.mode === 'play') {
      this.hud.popup(`${{ claw: 'CLAWED', bite: `${BITTEN[part.name.replace(/[LR]$/, '')]} BITTEN`, pounce: by.nature.weight > 2 ? 'KNOCKED DOWN' : 'LEAPT ON' }[how]} ${Math.round(dmg)}`, point, this.camera, 'hurt');
      this.shake = Math.min(1, this.shake + clamp(dmg / 40, 0.15, 0.5));
    }
    if (!wasDead && victim.dead) {
      this.slowmo = 0.45;
      this.crowd.react('kill', 1, 'enemy');
    } else this.crowd.react('hit', clamp(dmg / 30, 0.2, 1), 'enemy');
  }

  private onClash(a: WeaponHit, ah: number, b: WeaponHit, bh: number) {
    if (a.fighter === b.fighter) return;
    const key = 1000 + Math.min(a.fighter.slot, b.fighter.slot) * 16 + Math.max(a.fighter.slot, b.fighter.slot);
    if (this.cooldowns.has(key)) return;
    const world = this.world!;
    const point = this.contactPoint(world.getCollider(ah), world.getCollider(bh), a.fighter, a.wpart);
    const va = a.fighter.weaponPointVelocity(point, STEP, new THREE.Vector3());
    const vb = b.fighter.weaponPointVelocity(point, STEP, new THREE.Vector3());
    const speed = va.sub(vb).length();
    if (speed < 2.5) {
      if (speed > 0.9 && !this.cooldowns.has(key + 1000) && !WOODEN.test(a.wpart.name + b.wpart.name)) {
        this.cooldowns.set(key + 1000, 0.35);
        this.sfx.scrape((speed - 0.9) / 1.6, this.placeOf(point));
      }
      return;
    }
    this.cooldowns.set(key, 0.12);
    const i = clamp(speed / 14, 0.15, 1);
    const made = (p: WeaponPart) => (WOODEN.test(p.name) ? 'wood' as const : 'steel' as const);
    this.sfx.clash(made(a.wpart), made(b.wpart), i, this.placeOf(point));
    this.fx.sparks(point, Math.round(5 + i * 20));
    if (this.mode === 'play' && (a.fighter.isPlayer || b.fighter.isPlayer)) {
      this.shake = Math.min(1, this.shake + 0.08 * i);
      if (i > 0.5) this.hud.popup('PARRY', point, this.camera, 'weak');
    }
  }
}
