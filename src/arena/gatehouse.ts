import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SIMPLE_LAYER } from '../render/puddles';
import { Timber, type Fire } from './timber';
import { expDamp, rand } from '../core/maths';

/** Inside of a fighters' pen: half its width, its depth, and wall and ridge heights. */
const HALF = 4, DEPTH = 7.7, EAVE = 2.65, RIDGE = 3.9;
/** Half the gateway's width, and how high it is. */
const DOOR = 1.15, DOOR_H = 2.45;

/** A timber lift gate between a pen and the pit. */
export class Gate {
  /** What it is moving toward: 0 shut, 1 open. */
  open = 0;
  private lift = 0;
  private readonly bars: THREE.Object3D;
  readonly z: number;

  constructor(bars: THREE.Object3D, z: number) {
    this.bars = bars;
    this.z = z;
  }

  /** Hauled up in jerks, let go to fall. True at the moment it hits the ground. */
  update(dt: number) {
    const before = this.lift;
    if (this.open > this.lift) this.lift = Math.min(this.open, this.lift + dt * (0.75 + 0.4 * Math.sin(this.lift * 40)));
    else this.lift = Math.max(this.open, this.lift - Math.max(0.35, (1 - this.lift) * 5) * dt);
    this.bars.position.y = this.lift * DOOR_H;
    return before > 0 && this.lift === 0;
  }

  get raised() { return this.lift; }

  snap(open: number) {
    this.open = this.lift = open;
    this.bars.position.y = open * DOOR_H;
  }
}

/**
 * The shed a fighter waits in, with a lift gate into the pit. The pit side is at `z`; the shed runs
 * away from it. Boards are laid with gaps, so real daylight falls through them.
 */
export function buildPen(scene: THREE.Scene, z: number, floor: THREE.Material, furnished: boolean) {
  const t = new Timber(), dir = Math.sign(z);
  const place = new THREE.Matrix4().makeRotationY(dir < 0 ? Math.PI : 0).setPosition(0, 0, z);
  t.base.copy(place);
  const roofAt = (x: number) => RIDGE - (Math.abs(x) / HALF) * (RIDGE - EAVE);

  // Upright boards: front (either side of the gate), back and sides.
  const boards = (from: number, to: number, put: (c: number, w: number) => void) => {
    for (let s = from; s < to - 0.05;) {
      const w = Math.min(rand(0.17, 0.3), to - s);
      put(s + w / 2, w);
      s += w + (Math.random() < 0.3 ? rand(0.02, 0.05) : 0.006);
    }
  };
  const across = (zz: number, side = 1) => (x: number, w: number) => t.beam([side * x, 0, zz], [side * x + rand(-0.02, 0.02), roofAt(x) - rand(0, 0.08), zz], w, 0.035);
  boards(DOOR + 0.15, HALF, across(0));
  boards(DOOR + 0.15, HALF, across(0, -1));
  boards(-HALF, HALF, across(DEPTH));
  for (const x of [-HALF, HALF]) {
    boards(0, DEPTH, (zz, w) => t.beam([x, 0, zz], [x, EAVE, zz + rand(-0.02, 0.02)], 0.035, w));
    for (const y of [0.7, 2.1]) t.beam([x * 0.985, y, 0], [x * 0.985, y, DEPTH], 0.13, 0.07, { shade: 0.8 });
  }
  for (const y of [0.7, 2.1]) t.beam([-HALF, y, DEPTH - 0.06], [HALF, y, DEPTH - 0.06], 0.13, 0.07, { shade: 0.8 });

  // Frame.
  for (const zz of [0.15, 2.6, 5.1, DEPTH - 0.15]) {
    for (const s of [-1, 1]) {
      t.beam([s * (HALF - 0.12), 0, zz], [s * (HALF - 0.12), EAVE, zz], 0.2, undefined, { shade: 0.75 });
      t.beam([s * (HALF + 0.35), roofAt(HALF) - 0.17, zz], [0, RIDGE - 0.05, zz], 0.13, 0.16, { shade: 0.7 });
    }
    if (zz > 1) t.beam([-HALF, EAVE - 0.02, zz], [HALF, EAVE + 0.03, zz], 0.19, 0.2, { shade: 0.7 });
  }
  t.beam([0, RIDGE - 0.02, -0.3], [0, RIDGE - 0.02, DEPTH + 0.3], 0.16, undefined, { shade: 0.7 });

  // Roof, from eave to ridge, with boards gone where the sun can reach the middle of the floor.
  for (const s of [-1, 1]) {
    boards(-0.35, DEPTH + 0.35, (zz, w) => {
      if (furnished && s * dir > 0 && ((zz > 4.25 && zz < 4.8) || (zz > 1.9 && zz < 2.2))) return;
      const y = rand(0, 0.025);
      t.beam([s * (HALF + 0.55), EAVE - 0.17 + y, zz], [0, RIDGE + 0.06 + y, zz], 0.03, w, { shade: 0.85 });
    });
  }

  // Gateway: two tall trunks the gate runs up between.
  for (const s of [-1, 1]) {
    t.beam([s * (DOOR + 0.14), 0, -0.08], [s * (DOOR + 0.1), 5.35, -0.08], 0.36, undefined, { taper: 0.85, shade: 0.85 });
    t.beam([s * (DOOR + 1.35), 0, -0.55], [s * (DOOR + 0.2), 3.3, -0.12], 0.15, undefined, { shade: 0.8 });
  }
  t.beam([-DOOR - 0.75, 5.1, -0.08], [DOOR + 0.75, 5.18, -0.08], 0.26, undefined, { shade: 0.8 });
  t.beam([-DOOR - 0.35, DOOR_H + 0.16, -0.14], [DOOR + 0.35, DOOR_H + 0.14, -0.14], 0.24, 0.24, { shade: 0.85 });

  if (furnished) {
    // Bench, spears in a rack, stakes in the corner.
    t.beam([-3.55, 0.46, 1.1], [-3.55, 0.45, 3.9], 0.06, 0.34);
    for (const zz of [1.35, 3.6]) for (const s of [-1, 1]) t.beam([-3.55 + s * 0.13, 0, zz], [-3.55 + s * 0.08, 0.44, zz], 0.07);
    for (const y of [0.75, 1.55]) t.beam([3.72, y, 1], [3.72, y, 3.6], 0.1, 0.08);
    for (let i = 0; i < 6; i++) t.beam([3.45, 0, 1.2 + i * 0.4], [3.68, 2.2, 1.2 + i * 0.4], 0.035, undefined, { taper: 0.9 });
    for (let i = 0; i < 5; i++) t.beam([-3.2 + i * 0.13, 0, 7.1], [-3.35 + i * 0.16, rand(1.7, 2.4), 7.5], 0.05);
  }
  scene.add(t.build());

  // The gate itself.
  const g = new Timber();
  for (let x = -DOOR + 0.12; x < DOOR; x += 0.254) g.beam([x, 0.02, 0.2], [x, DOOR_H, 0.2], 0.085, 0.07, { shade: 0.7 });
  for (const y of [0.25, 0.85, 1.45, 2.05]) g.beam([-DOOR, y, 0.14], [DOOR, y, 0.14], 0.1, 0.07, { shade: 0.8 });
  const bars = new THREE.Group(), hung = new THREE.Group();
  bars.add(g.build());
  hung.applyMatrix4(place);
  hung.add(bars);
  scene.add(hung);

  // Iron: baskets for the torches beside the gate, a fire basket inside, spearheads, chains.
  const iron: THREE.BufferGeometry[] = [], fires: Fire[] = [];
  const add = (geo: THREE.BufferGeometry, x: number, y: number, zz: number) => iron.push(geo.translate(x, y, zz).applyMatrix4(place));
  const legs = (x: number, zz: number, len: number, lean: number, r: number) => {
    for (let i = 0; i < 3; i++) add(new THREE.CylinderGeometry(r, r, len, 6).rotateZ(lean).translate(Math.sin(lean) * len * 0.5, Math.cos(lean) * len * 0.5, 0).rotateY(i * 2.094 + 0.4), x, 0, zz);
  };
  const basket = (x: number, y: number, zz: number, r: number, size: number) => {
    for (let i = 0; i < 9; i++) add(new THREE.CylinderGeometry(0.009, 0.009, r * 1.9, 5).rotateZ(-0.3).translate(r * 0.85, 0, 0).rotateY((i / 9) * Math.PI * 2), x, y, zz);
    for (const [ry, rr] of [[-0.8, 0.6], [0, 0.88], [0.85, 1.13]]) add(new THREE.TorusGeometry(r * rr, 0.012, 5, 18).rotateX(Math.PI / 2), x, y + r * ry, zz);
    fires.push({ at: new THREE.Vector3(x, y - r * 0.4, zz).applyMatrix4(place), size });
  };
  for (const s of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.022, 0.03, 1.45, 7), s * 1.95, 0.72, -0.75);
    legs(s * 1.95, -0.75, 0.5, 0.95, 0.014);
    basket(s * 1.95, 1.6, -0.75, 0.17, 0.42);
  }
  if (furnished) {
    legs(-2.15, 1.9, 0.62, 0.32, 0.016);
    basket(-2.15, 0.8, 1.9, 0.25, 0.5);
    for (let i = 0; i < 6; i++) if (i % 2) add(new THREE.ConeGeometry(0.035, 0.26, 4), 3.69, 2.32, 1.2 + i * 0.4);
    for (const s of [-1, 1]) for (let y = 0; y < 14; y++) add(new THREE.TorusGeometry(0.035, 0.009, 4, 8).rotateY(y % 2 ? Math.PI / 2 : 0), s * 2.3, 1.85 + y * 0.055, 2.6);
  }
  const ironMesh = new THREE.Mesh(mergeGeometries(iron), new THREE.MeshStandardMaterial({ color: 0x3a3836, roughness: 0.62, metalness: 0.7 }));
  ironMesh.castShadow = true;
  scene.add(ironMesh);

  if (furnished) {
    const barrels: THREE.BufferGeometry[] = [];
    for (const [x, zz] of [[-3.45, 4.75], [-3.3, 5.6], [3.3, 6.9]]) {
      const side = Array.from({ length: 9 }, (_, i) => new THREE.Vector2(0.27 + 0.06 * Math.sin((i / 8) * Math.PI) + (i === 1 || i === 7 ? 0.008 : 0), i * 0.11));
      barrels.push(new THREE.LatheGeometry([...side, new THREE.Vector2(0.24, 0.84), new THREE.Vector2(0, 0.84)], 18).translate(x, 0, zz).applyMatrix4(place));
    }
    const mesh = new THREE.Mesh(mergeGeometries(barrels), new THREE.MeshStandardMaterial({ color: 0x4a3625, roughness: 0.85, side: THREE.DoubleSide }));
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, DEPTH).rotateX(-Math.PI / 2).translate(0, 0.006, DEPTH / 2).applyMatrix4(place), floor);
  ground.receiveShadow = true;
  ground.renderOrder = 3;
  ground.layers.enable(SIMPLE_LAYER);
  scene.add(ground);
  return { gate: new Gate(bars, z), fires };
}

/** Flicker for a firelight, around 1. */
export const flicker = (t: number) => 0.9 + 0.1 * Math.sin(t * 11.3) * Math.sin(t * 7.1 + 1) + 0.06 * Math.sin(t * 23.7) + 0.05 * Math.sin(t * 3.1);

/** Exposure while going between the gloom of the pen and daylight; eyes take a moment to adjust. */
export class EyeAdaptation {
  private exposure = 1;
  update(indoor: number, dt: number) {
    const want = 1 + 0.75 * indoor;
    this.exposure += (want - this.exposure) * expDamp(2.2, dt);
    return this.exposure;
  }
}
