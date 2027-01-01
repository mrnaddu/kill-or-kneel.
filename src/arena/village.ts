import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture } from './timber';
import { snowy } from './maps';
import { rand } from '../core/maths';

/** Ragged layered conifer: each skirt of branches droops and is cut unevenly. */
function conifer() {
  const pos: number[] = [], tone: number[] = [], tiers = 9, H = 9.5, SIDES = 11;
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1), y = 1.3 + f * (H - 2.1), r = (1 - f) ** 0.85 * 1.75 + 0.22, top = y + 1.15 - f * 0.3;
    const ring = Array.from({ length: SIDES * 2 }, (_, k) => {
      const a = (k / (SIDES * 2)) * Math.PI * 2 + i * 0.7, rr = r * (k % 2 ? rand(0.42, 0.6) : rand(0.85, 1.18));
      return [Math.cos(a) * rr, y - (k % 2 ? 0 : rand(0.2, 0.5)), Math.sin(a) * rr];
    });
    ring.forEach((p, k) => {
      pos.push(0, top, 0, ...ring[(k + 1) % ring.length], ...p);
      tone.push(0.35, 0.35, 0.35, 1, 1, 1, 1, 1, 1);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(tone, 3));
  g.computeVertexNormals();
  return g;
}

/** Bare branching tree. */
function bareTree() {
  const parts: THREE.BufferGeometry[] = [], up = new THREE.Vector3(0, 1, 0);
  const grow = (from: THREE.Vector3, dir: THREE.Vector3, len: number, r: number, depth: number) => {
    const to = from.clone().addScaledVector(dir, len);
    parts.push(new THREE.CylinderGeometry(r * 0.62, r, len, depth > 2 ? 6 : 3, 1, true)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir)).translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2));
    if (!depth) return;
    for (let i = 0; i < 3; i++) {
      const d = dir.clone().add(new THREE.Vector3(rand(-0.8, 0.8), rand(-0.1, 0.45), rand(-0.8, 0.8))).normalize();
      grow(from.clone().lerp(to, i ? rand(0.6, 1) : 1), d, len * rand(0.6, 0.8), r * 0.58, depth - 1);
    }
  };
  grow(new THREE.Vector3(), up.clone(), 2.6, 0.2, 4);
  return mergeGeometries(parts);
}

const UP = new THREE.Vector3(0, 1, 0);
const place = (x: number, y: number, z: number, yaw: number, s = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, yaw), new THREE.Vector3(s, s, s));

/** Bearing in degrees, distance, width, wall height, depth and roof pitch of each house. */
const HOUSES = [
  [2, 25, 8, 3.2, 5.5, 3.6], [20, 34, 7, 3, 5, 3.4], [68, 29, 7.5, 4.6, 5.5, 3.6], [112, 27, 8, 3.1, 5.4, 3.5],
  [160, 33, 7, 3, 5, 3.3], [181, 25, 9, 4.8, 5.8, 3.8], [203, 33, 7, 3, 5, 3.4], [248, 27, 8, 4.7, 5.6, 3.6],
  [262, 35, 7, 3.1, 5.2, 3.6], [291, 28, 7.5, 3.1, 5.4, 3.7], [338, 33, 8, 4.6, 5.6, 3.6],
];

/** What lies beyond the stands: a poor timber-framed village, its church, and the forest behind. Returns its lamps. */
export function buildVillage(scene: THREE.Object3D) {
  const plaster = canvasTexture(512, 256, true, (g) => {
    g.fillStyle = '#8d8471';
    g.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = Math.random() < 0.6 ? `rgba(58,48,36,${rand(0.03, 0.13)})` : `rgba(190,180,158,${rand(0.03, 0.12)})`;
      g.beginPath();
      g.ellipse(rand(0, 512), rand(0, 256), rand(6, 50), rand(5, 34), rand(0, 3), 0, 7);
      g.fill();
    }
    const damp = g.createLinearGradient(0, 150, 0, 256);
    damp.addColorStop(0, 'rgba(38,32,22,0)');
    damp.addColorStop(1, 'rgba(38,32,22,0.75)');
    g.fillStyle = damp;
    g.fillRect(0, 150, 512, 106);
    g.strokeStyle = '#2a2119';
    g.lineWidth = 15;
    const line = (a: number, b: number, c: number, d: number) => {
      g.beginPath();
      g.moveTo(a, b);
      g.lineTo(c, d);
      g.stroke();
    };
    for (const y of [6, 122, 250]) line(0, y, 512, y + rand(-3, 3));
    for (const x of [7, 128, 256, 384, 505]) line(x, 0, x + rand(-4, 4), 256);
    line(10, 246, 124, 128);
    line(500, 246, 388, 128);
    g.fillStyle = '#0d0a08';
    g.fillRect(166, 34, 52, 58);
    g.fillRect(296, 34, 52, 58);
    g.fillRect(270, 140, 66, 116);
  });
  // A lamp behind one window of each wall.
  const lamplight = canvasTexture(512, 256, true, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 512, 256);
    const glow = g.createRadialGradient(192, 66, 4, 192, 66, 44);
    glow.addColorStop(0, '#ffc46a');
    glow.addColorStop(1, '#8a3c10');
    g.fillStyle = glow;
    g.fillRect(168, 36, 48, 54);
    g.fillStyle = '#000';
    g.fillRect(190, 34, 4, 58);
    g.fillRect(166, 60, 52, 4);
  });
  const thatch = canvasTexture(256, 256, true, (g) => {
    g.fillStyle = '#544a39';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3800; i++) {
      g.strokeStyle = Math.random() < 0.55 ? `rgba(26,20,13,${rand(0.1, 0.4)})` : `rgba(146,130,98,${rand(0.08, 0.3)})`;
      const x = rand(0, 256), y = rand(0, 256);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + rand(-3, 3), y + rand(8, 30));
      g.stroke();
    }
  });

  const walls: THREE.BufferGeometry[] = [], roofs: THREE.BufferGeometry[] = [], taken: [number, number][] = [];
  for (const [deg, r, w, h, d, pitch] of HOUSES) {
    const a = (deg * Math.PI) / 180, x = Math.cos(a) * r, z = Math.sin(a) * r, m = place(x, 0, z, -a - Math.PI / 2 + rand(-0.45, 0.45));
    taken.push([x, z]);
    walls.push(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0).applyMatrix4(m));
    const over = 0.55, half = d / 2 + over, drop = (over / (d / 2)) * pitch;
    const roof = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-half, -drop), new THREE.Vector2(half, -drop), new THREE.Vector2(0, pitch)]), { depth: w + 1, bevelEnabled: false, steps: 1 });
    roof.translate(0, h, -(w + 1) / 2).rotateY(Math.PI / 2);
    const uv = roof.attributes.uv, p = roof.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 2.4, p.getY(i) / 2.4);
    roofs.push(roof.applyMatrix4(m));
  }
  const lit = new THREE.MeshStandardMaterial({ map: plaster, roughness: 0.95, emissive: 0xffffff, emissiveMap: lamplight, emissiveIntensity: 0 });
  scene.add(
    new THREE.Mesh(mergeGeometries(walls), lit),
    new THREE.Mesh(mergeGeometries(roofs), snowy(new THREE.MeshStandardMaterial({ map: thatch, roughness: 1 }))),
  );

  // The church.
  const stone = snowy(new THREE.MeshStandardMaterial({ color: 0x5f5a52, roughness: 0.96 }));
  const slate = snowy(new THREE.MeshStandardMaterial({ color: 0x2c2d30, roughness: 0.8, flatShading: true }));
  const church = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    church.add(m);
  };
  add(new THREE.BoxGeometry(5, 17, 5), stone, 0, 8.5, 0);
  add(new THREE.ConeGeometry(4.1, 9, 4).rotateY(Math.PI / 4), slate, 0, 21.5, 0);
  add(new THREE.BoxGeometry(7.5, 8, 15), stone, 0, 4, 9);
  add(new THREE.CylinderGeometry(0.01, 5.6, 5, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 2), slate, 0, 10.5, 9);
  for (const x of [-1, 1]) add(new THREE.BoxGeometry(0.8, 2.6, 5.1), new THREE.MeshBasicMaterial({ color: 0x0c0b0a }), x, 13.6, 0);
  church.position.set(-23, 0, -45);
  church.rotation.y = 0.5;
  taken.push([-23, -45], [-19, -37]);
  scene.add(church);

  // Forest: thin close by, a dark wall further off.
  const spot = (near: number, far: number): [number, number] => {
    for (;;) {
      const a = rand(0, Math.PI * 2), r = rand(near, far), x = Math.cos(a) * r, z = Math.sin(a) * r;
      if ((Math.abs(x) > 6 || Math.abs(z) > 24) && taken.every(([hx, hz]) => Math.hypot(hx - x, hz - z) > 7.5)) return [x, z];
    }
  };
  const pines = new THREE.InstancedMesh(conifer(), snowy(new THREE.MeshStandardMaterial({ color: 0x1f261c, roughness: 1, vertexColors: true, side: THREE.DoubleSide })), 170);
  for (let i = 0; i < pines.count; i++) {
    const [x, z] = i < 22 ? spot(24, 40) : spot(46, 74);
    pines.setMatrixAt(i, place(x, -0.2, z, rand(0, 6), rand(0.75, 1.5)));
  }
  const bare = new THREE.InstancedMesh(bareTree(), snowy(new THREE.MeshStandardMaterial({ color: 0x2b241d, roughness: 1 })), 12);
  for (let i = 0; i < bare.count; i++) {
    const [x, z] = spot(21, 34);
    bare.setMatrixAt(i, place(x, -0.1, z, rand(0, 6), rand(0.8, 1.25)));
  }
  scene.add(pines, bare);
  return lit;
}

/** Long painted cloths hung round the pit: faded, frayed, moving in the wind. Returns their clock. */
export function buildBanners(scene: THREE.Scene, spots: { x: number; z: number }[], y: number) {
  const time = { value: 0 };
  const designs: ((g: CanvasRenderingContext2D) => void)[] = [
    (g) => {
      g.fillStyle = '#4a1512';
      g.fillRect(0, 0, 128, 320);
      g.fillStyle = '#b3a482';
      g.fillRect(52, 0, 24, 320);
      g.fillRect(0, 86, 128, 24);
    },
    (g) => {
      g.fillStyle = '#8b7443';
      g.fillRect(0, 0, 128, 320);
      g.strokeStyle = '#231c17';
      g.lineWidth = 20;
      for (const o of [70, 128]) {
        g.beginPath();
        g.moveTo(-6, o + 58);
        g.lineTo(64, o);
        g.lineTo(134, o + 58);
        g.stroke();
      }
    },
    (g) => {
      g.fillStyle = '#1b2430';
      g.fillRect(0, 0, 128, 320);
      g.fillStyle = '#978b72';
      g.beginPath();
      g.moveTo(0, 60);
      g.lineTo(0, 100);
      g.lineTo(128, 210);
      g.lineTo(128, 170);
      g.fill();
    },
  ];
  const mats = designs.map((draw) => {
    const map = canvasTexture(128, 320, true, (g) => {
      draw(g);
      for (let i = 0; i < 160; i++) {
        g.fillStyle = Math.random() < 0.7 ? `rgba(22,16,10,${rand(0.04, 0.2)})` : `rgba(180,165,135,${rand(0.03, 0.12)})`;
        g.beginPath();
        g.ellipse(rand(0, 128), rand(0, 320), rand(2, 24), rand(6, 50), 0, 0, 7);
        g.fill();
      }
      g.globalCompositeOperation = 'destination-out'; // frayed hem
      for (let x = 0; x < 128; x += rand(4, 13)) {
        const h = rand(6, 46), w = rand(3, 11);
        g.beginPath();
        g.moveTo(x, 321);
        g.lineTo(x + w / 2, 320 - h);
        g.lineTo(x + w, 321);
        g.fill();
      }
    });
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    const m = new THREE.MeshStandardMaterial({ map, roughness: 0.95, side: THREE.DoubleSide, alphaTest: 0.5 });
    m.onBeforeCompile = (s) => {
      s.uniforms.wind = time;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float wind;').replace('#include <begin_vertex>', `
        vec3 transformed = position;
        float hang = 1.0 - uv.y, beat = wind * 2.1 + modelMatrix[3][0] * 1.7;
        transformed.z += hang * (0.1 * sin(beat - hang * 4.0 + position.x * 2.0) + 0.05 * sin(beat * 1.9 - hang * 7.0));
        transformed.x += hang * 0.05 * sin(beat * 0.7 - hang * 3.0);`);
    };
    return m;
  });
  const cloth = new THREE.PlaneGeometry(0.85, 2.1, 5, 12).translate(0, -1.05, 0);
  spots.forEach(({ x, z }, i) => {
    const flag = new THREE.Mesh(cloth, mats[i % 3]);
    flag.position.set(x * 0.985, y, z * 0.985);
    flag.lookAt(0, y, 0);
    flag.castShadow = true;
    scene.add(flag);
  });
  return time;
}
