import * as THREE from 'three';
import { coated } from '../render/clearcoat';
import { fractal, heightsOf, normalMap } from '../render/relief';

type HitKind = 'blade' | 'blunt';

export interface WeaponPart {
  name: string;
  shape: 'box' | 'cyl' | 'ball';
  /** box: half extents; cyl: [radius, halfHeight]; ball: [radius] */
  size: number[];
  /** Centre along the weapon axis (local +Y runs from the grip toward the tip). */
  y: number;
  mass: number;
  kind: HitKind;
  mult: number;
  /** Hits on a blade part beyond this local Y can count as thrusts. */
  tipFrom?: number;
}

export interface WeaponDef {
  id: 'longsword' | 'mace' | 'spear';
  name: string;
  parts: WeaponPart[];
  mass: number;
  mainHandY: number;
  offHandY: number;
  /** Max force the arms can put through the weapon (N). */
  force: number;
  /** Max angular acceleration of the weapon (rad/s^2). */
  angAcc: number;
  maxSpeed: number;
  /** How far in front of the chest the hands sit in guard. */
  reachZ: number;
  /** Pelvis-to-pelvis distance at which the end of the weapon lands on the body. */
  reach: number;
  tipY: number;
  hasPoint: boolean;
  build: () => THREE.Group;
}

/** Canvas texture helper; `srgb` for colour maps, linear for roughness maps. */
function wearTexture(size: number, srgb: boolean, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Used, field-maintained steel: fine scratches, grime in the low spots, a little rust. */
function drawSteel(g: CanvasRenderingContext2D, s: number) {
  g.fillStyle = '#d8d8d8';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * s, y = Math.random() * s, r = 10 + Math.random() * 36;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const rust = Math.random() < 0.25;
    grad.addColorStop(0, rust ? 'rgba(120,70,40,0.25)' : 'rgba(40,40,40,0.22)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.lineWidth = 1;
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * s, y = Math.random() * s, a = Math.random() * Math.PI, l = 4 + Math.random() * 22;
    g.strokeStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.35)' : 'rgba(30,30,30,0.3)';
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
}

function drawLeather(g: CanvasRenderingContext2D, s: number) {
  g.fillStyle = '#d0d0d0';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`;
    g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  for (let i = 0; i < 14; i++) {
    const x = Math.random() * s, y = Math.random() * s, r = 10 + Math.random() * 30;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

const steelColor = wearTexture(256, true, drawSteel);
const steelRough = wearTexture(256, false, drawSteel);
const leatherColor = wearTexture(128, true, drawLeather);
/** A painted map's own light and dark as relief, over the unevenness left by the hammer. */
const relief = (map: THREE.Texture, steep: number, dents: number) => {
  const h = heightsOf(map), n = fractal((map.image as HTMLCanvasElement).width, 6, 5);
  for (let i = 0; i < h.length; i++) h[i] += n[i] * dents;
  return normalMap(h, steep, map);
};

const MATS = {
  steel: coated({
    color: 0xb9bdc3,
    metalness: 0.9,
    roughness: 0.42,
    map: steelColor,
    roughnessMap: steelRough,
    normalMap: relief(steelColor, 0.6, 2),
  }, 0.8, 0.1),
  mail: new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.8, roughness: 0.55 }),
  darkSteel: coated({ color: 0x51555b, metalness: 0.85, roughness: 0.4 }, 0.6, 0.18),
  wood: new THREE.MeshStandardMaterial({ color: 0x6e4a2a, roughness: 0.8 }),
  leather: coated({ color: 0x4a301e, roughness: 0.78, map: leatherColor, normalMap: relief(leatherColor, 3, 0.6) }, 0.3, 0.42),
  brass: coated({ color: 0xb48a3a, metalness: 0.85, roughness: 0.38 }, 0.5, 0.2),
  hair: new THREE.MeshStandardMaterial({ color: 0x2e2118, roughness: 0.9 }),
  eye: new THREE.MeshStandardMaterial({ color: 0x0d0d0d, roughness: 0.4 }),
};

function add(g: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, y = 0, x = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  g.add(m);
  return m;
}

/** Flat blade/head outline in the XY plane, extruded to a thin plate. */
function profile(points: [number, number][], thickness: number) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.5,
    bevelSize: thickness * 0.6,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -thickness / 2);
  geo.computeVertexNormals();
  return geo;
}

const mass = (parts: WeaponPart[]) => parts.reduce((a, p) => a + p.mass, 0);

const swordParts: WeaponPart[] = [
  { name: 'pommel', shape: 'ball', size: [0.034], y: -0.25, mass: 0.35, kind: 'blunt', mult: 0.7 },
  { name: 'grip', shape: 'cyl', size: [0.018, 0.115], y: -0.11, mass: 0.15, kind: 'blunt', mult: 0.2 },
  { name: 'guard', shape: 'box', size: [0.12, 0.012, 0.016], y: 0.02, mass: 0.2, kind: 'blunt', mult: 0.45 },
  { name: 'blade', shape: 'box', size: [0.026, 0.45, 0.01], y: 0.48, mass: 0.85, kind: 'blade', mult: 1, tipFrom: 0.78 },
];

const maceParts: WeaponPart[] = [
  { name: 'haft', shape: 'cyl', size: [0.017, 0.36], y: 0.06, mass: 0.6, kind: 'blunt', mult: 0.3 },
  { name: 'butt', shape: 'ball', size: [0.026], y: -0.31, mass: 0.1, kind: 'blunt', mult: 0.4 },
  { name: 'head', shape: 'cyl', size: [0.058, 0.075], y: 0.47, mass: 1.2, kind: 'blunt', mult: 1.6 },
];

const spearParts: WeaponPart[] = [
  { name: 'shaft', shape: 'cyl', size: [0.017, 0.95], y: 0.2, mass: 1.0, kind: 'blunt', mult: 0.25 },
  { name: 'butt', shape: 'ball', size: [0.022], y: -0.76, mass: 0.1, kind: 'blunt', mult: 0.35 },
  { name: 'head', shape: 'box', size: [0.026, 0.14, 0.01], y: 1.27, mass: 0.35, kind: 'blade', mult: 1.15, tipFrom: 1.28 },
];

export const WEAPONS: Record<WeaponDef['id'], WeaponDef> = {
  longsword: {
    id: 'longsword',
    name: 'Longsword',
    parts: swordParts,
    mass: mass(swordParts),
    mainHandY: -0.048, // just clear of the crossguard
    offHandY: -0.165,
    force: 270,
    angAcc: 155,
    maxSpeed: 9.5,
    reachZ: 0.4,
    reach: 1.7,
    tipY: 0.94,
    hasPoint: true,
    build: () => {
      const g = new THREE.Group();
      add(g, new THREE.SphereGeometry(0.034, 14, 10), MATS.steel, -0.25).scale.set(1, 0.85, 0.8);
      add(g, new THREE.CylinderGeometry(0.0165, 0.0185, 0.23, 10), MATS.leather, -0.11);
      add(g, new THREE.BoxGeometry(0.25, 0.022, 0.028), MATS.steel, 0.02);
      add(g, profile([[-0.025, 0.03], [-0.019, 0.8], [0, 0.94], [0.019, 0.8], [0.025, 0.03]], 0.004), MATS.steel);
      add(g, new THREE.BoxGeometry(0.007, 0.5, 0.0085), MATS.darkSteel, 0.33);
      return g;
    },
  },
  mace: {
    id: 'mace',
    name: "Footman's Mace",
    parts: maceParts,
    mass: mass(maceParts),
    mainHandY: 0,
    offHandY: -0.2,
    force: 310,
    angAcc: 105,
    maxSpeed: 9,
    reachZ: 0.52,
    reach: 1.36,
    tipY: 0.56,
    hasPoint: false,
    build: () => {
      const g = new THREE.Group();
      add(g, new THREE.CylinderGeometry(0.016, 0.016, 0.72, 10), MATS.wood, 0.06);
      add(g, new THREE.CylinderGeometry(0.0185, 0.0185, 0.28, 10), MATS.leather, -0.08);
      add(g, new THREE.SphereGeometry(0.026, 12, 8), MATS.darkSteel, -0.31);
      add(g, new THREE.CylinderGeometry(0.03, 0.03, 0.16, 12), MATS.darkSteel, 0.47);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const f = add(g, new THREE.BoxGeometry(0.055, 0.13, 0.008), MATS.steel, 0.47, Math.cos(a) * 0.045, Math.sin(a) * 0.045);
        f.rotation.y = -a;
      }
      add(g, new THREE.ConeGeometry(0.022, 0.05, 10), MATS.steel, 0.575);
      return g;
    },
  },
  spear: {
    id: 'spear',
    name: 'Spear',
    parts: spearParts,
    mass: mass(spearParts),
    mainHandY: -0.3, // the rear hand, at the hip
    offHandY: 0.04,
    force: 290,
    angAcc: 85,
    maxSpeed: 8.5,
    reachZ: 0.28,
    reach: 2.15,
    tipY: 1.42,
    hasPoint: true,
    build: () => {
      const g = new THREE.Group();
      add(g, new THREE.CylinderGeometry(0.016, 0.016, 1.9, 10), MATS.wood, 0.2);
      add(g, new THREE.CylinderGeometry(0.014, 0.02, 0.12, 10), MATS.darkSteel, 1.14);
      add(g, profile([[-0.008, 1.16], [-0.03, 1.25], [-0.022, 1.32], [0, 1.42], [0.022, 1.32], [0.03, 1.25], [0.008, 1.16]], 0.006), MATS.steel);
      add(g, new THREE.SphereGeometry(0.021, 10, 8), MATS.darkSteel, -0.76);
      add(g, new THREE.CylinderGeometry(0.019, 0.019, 0.12, 10), MATS.leather, -0.3);
      add(g, new THREE.CylinderGeometry(0.019, 0.019, 0.12, 10), MATS.leather, 0.04);
      return g;
    },
  },
};
