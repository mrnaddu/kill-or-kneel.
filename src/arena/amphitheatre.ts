import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightsOf, normalMap } from '../render/relief';
import { canvasTexture } from './timber';
import { pick, rand } from '../core/maths';

/** Where the seats begin, how many rows there are, and each row's depth and height. */
const INNER = 20.4, WALL = 3.1, ROWS = 8, DEEP = 1.05, RISE = 0.62;
const BAYS = 44;

/** Worn sandstone blocks: four courses to a tile of two metres. */
function sandstone() {
  const W = 512, blocks = Array.from({ length: 4 }, (_, row) => {
    const cuts = [0, rand(110, 150), rand(240, 280), rand(370, 400)];
    return cuts.map((x, i) => ({ x: x + (row % 2) * 64, y: row * 128, w: (cuts[i + 1] ?? W) - x, tone: rand(-1, 1) }));
  }).flat();
  const pits = Array.from({ length: 900 }, () => [Math.random() * W, Math.random() * W, rand(0.6, 3.4), Math.random()]);
  const paint = (base: (tone: number) => string, joint: string, pit: string) => (g: CanvasRenderingContext2D) => {
    for (const b of blocks) for (const ox of [0, -W]) {
      g.fillStyle = joint;
      g.fillRect(b.x + ox, b.y, b.w, 128);
      g.fillStyle = base(b.tone);
      g.beginPath();
      g.roundRect(b.x + ox + 2.5, b.y + 2.5, b.w - 5, 123, 7);
      g.fill();
    }
    g.fillStyle = pit;
    for (const [x, y, r, a] of pits) {
      g.globalAlpha = a * 0.5;
      g.beginPath();
      g.ellipse(x, y, r * 1.6, r, 0, 0, 7);
      g.fill();
    }
    g.globalAlpha = 1;
  };
  const map = canvasTexture(W, W, true, (g) => {
    paint((t) => `rgb(${168 + t * 15},${143 + t * 15},${108 + t * 14})`, '#5f4c36', '#5a452f')(g);
    for (let i = 0; i < 70; i++) { // rain streaks and sun-bleached patches
      const x = rand(0, W), y = rand(0, W), dark = Math.random() < 0.6;
      g.fillStyle = dark ? `rgba(70,52,34,${rand(0.03, 0.12)})` : `rgba(226,205,168,${rand(0.03, 0.12)})`;
      g.fillRect(x, y, rand(4, dark ? 18 : 70), rand(30, 160));
    }
  });
  const bumps = heightsOf(canvasTexture(W, W, false, paint((t) => `rgb(${190 + t * 22},${190 + t * 22},${190 + t * 22})`, '#404040', '#505050')));
  return new THREE.MeshStandardMaterial({ map, normalMap: normalMap(bumps, 3, map), roughness: 0.96, vertexColors: true, side: THREE.DoubleSide });
}

const shaded = (g: THREE.BufferGeometry, tone: (x: number, y: number, z: number) => number) => {
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) c.fill(tone(p.getX(i), p.getY(i), p.getZ(i)), i * 3, i * 3 + 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
};

/** Rows of stone seats right round the ring, a broken arcade above them, and people in the seats. */
export function buildAmphitheatre() {
  const group = new THREE.Group(), stone = sandstone(), parts: THREE.BufferGeometry[] = [];

  // Seats: every tread and riser is its own strip, so the edges stay sharp.
  const strip = (r0: number, y0: number, r1: number, y1: number, dark = 1) => {
    const g = new THREE.LatheGeometry([new THREE.Vector2(r0, y0), new THREE.Vector2(r1, y1)], 112), uv = g.attributes.uv, long = Math.hypot(r1 - r0, y1 - y0);
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.round(r0 * 3), (uv.getY(i) * long + y0) / 2);
    parts.push(shaded(g, (_x, y) => dark * (0.7 + 0.3 * Math.min(1, y / 2.5))));
  };
  strip(INNER, WALL + 0.35, INNER, -0.1);
  strip(INNER + 0.4, WALL + 0.35, INNER, WALL + 0.35);
  strip(INNER + 0.4, WALL, INNER + 0.4, WALL + 0.35, 0.8);
  for (let i = 0; i < ROWS; i++) {
    const r = INNER + 0.4 + i * DEEP, y = WALL + i * RISE;
    strip(r + DEEP, y, r, y, 0.95);
    strip(r + DEEP, y + RISE, r + DEEP, y, 0.75);
  }

  // The arcade: arches between piers, its top broken away here and there.
  const back = INNER + 0.4 + ROWS * DEEP, floor = WALL + ROWS * RISE, wide = (2 * Math.PI * (back + 0.3)) / BAYS + 0.1;
  let ruin = 0;
  for (let i = 0; i < BAYS; i++) {
    ruin = Math.random() < 0.22 ? rand(0.6, 2.6) : ruin * 0.45;
    const top = 6.4 - ruin, w = wide / 2, open = w - 0.62, spring = 2.5;
    const wall = new THREE.Shape([new THREE.Vector2(-w, 0), new THREE.Vector2(w, 0), new THREE.Vector2(w, top + rand(-0.12, 0.12)), new THREE.Vector2(rand(-0.6, 0.6), top + rand(-0.3, 0.2)), new THREE.Vector2(-w, top + rand(-0.12, 0.12))]);
    if (top > spring + open + 0.4) {
      const hole = new THREE.Path();
      hole.moveTo(-open, 0.02);
      hole.lineTo(-open, spring);
      hole.absarc(0, spring, open, Math.PI, 0, true);
      hole.lineTo(open, 0.02);
      hole.closePath();
      wall.holes.push(hole);
    }
    const a = (i / BAYS) * Math.PI * 2, turn = new THREE.Matrix4().makeRotationY(-a - Math.PI / 2).setPosition(Math.cos(a) * (back + 0.3), floor, Math.sin(a) * (back + 0.3));
    const g = new THREE.ExtrudeGeometry(wall, { depth: 0.9, bevelEnabled: false, curveSegments: 7 });
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) / 2 + i * 0.37, uv.getY(k) / 2);
    const ledge = new THREE.BoxGeometry(wide, 0.22, 1.2).translate(0, spring + open + 0.55, 0.4);
    if (top > spring + open + 1) parts.push(shaded(ledge.toNonIndexed(), () => 0.92).applyMatrix4(turn));
    parts.push(shaded(g, (_x, y) => 0.72 + 0.28 * Math.min(1, y / 4)).applyMatrix4(turn));
  }
  const seats = new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g))), stone);
  seats.receiveShadow = true;
  group.add(seats);

  // Far spectators: a cloak and a head each, bobbing up when something happens.
  const time = { value: 0 }, stir = { value: 0 };
  const lively = (color: number) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 1 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { time, stir });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float time, stir;').replace('#include <begin_vertex>', `#include <begin_vertex>
        float who = fract(float(gl_InstanceID) * 0.618);
        transformed.y += stir * step(who, 0.3 + stir) * abs(sin(time * (5.0 + who * 3.0) + who * 40.0)) * 0.24;
        transformed.x += sin(time * (0.7 + who) + who * 50.0) * 0.03 * position.y;`);
    };
    return m;
  };
  // Hem, waist, shoulders, neck; flatter from front to back, with an arm down each side.
  const outline = [[0.2, 0], [0.17, 0.42], [0.2, 0.7], [0.225, 0.8], [0.17, 0.87], [0.06, 0.9], [0.05, 0.98]].map(([r, y]) => new THREE.Vector2(r, y));
  const arm = (side: number) => new THREE.CylinderGeometry(0.05, 0.038, 0.5, 5).rotateX(-side * 0.16).translate(-0.03, 0.57, side * 0.245);
  const cloak = mergeGeometries([new THREE.LatheGeometry(outline, 8).scale(0.66, 1, 1), arm(1), arm(-1)]), head = new THREE.IcosahedronGeometry(0.1, 1).scale(1, 1.22, 0.92).translate(-0.02, 1.06, 0);
  const at: THREE.Matrix4[] = [], m = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  for (let row = 0; row < ROWS; row++) {
    const r = INNER + 0.95 + row * DEEP;
    for (let a = 0; a < Math.PI * 2; a += 0.62 / r) {
      // Whole blocks sit emptier than others.
      if (Math.random() > 0.5 + 0.3 * Math.sin(a * 5 + 1) + 0.12 * Math.sin(a * 13)) continue;
      const b = a + rand(-0.006, 0.006), tall = rand(0.88, 1.14);
      at.push(m.compose(new THREE.Vector3(Math.cos(b) * r, WALL + row * RISE, Math.sin(b) * r), q.setFromAxisAngle(up, -b), new THREE.Vector3(tall, tall, tall)).clone());
    }
  }
  const bodies = new THREE.InstancedMesh(cloak, lively(0xffffff), at.length), heads = new THREE.InstancedMesh(head, lively(0xffffff), at.length);
  const cloth = [0xb9a98a, 0xcbbfa6, 0x8a4a33, 0x6b2a22, 0x9a7a48, 0x5a4a3a, 0x54604e, 0x7a6a56], skin = [0xb07e58, 0x8a5a3c, 0x6a4430, 0xc39a74], tint = new THREE.Color();
  at.forEach((where, i) => {
    bodies.setMatrixAt(i, where);
    heads.setMatrixAt(i, where);
    bodies.setColorAt(i, tint.set(pick(cloth)).multiplyScalar(rand(0.6, 1)));
    heads.setColorAt(i, tint.set(Math.random() < 0.55 ? pick([0x1c1410, 0x2e2118, 0x4a3220]) : pick(skin)));
  });
  bodies.frustumCulled = heads.frustumCulled = false;
  group.add(bodies, heads);
  return {
    group,
    update(dt: number, energy: number) {
      time.value += dt;
      stir.value += (Math.min(1, energy) - stir.value) * Math.min(1, dt * 3);
    },
  };
}
