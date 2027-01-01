import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { coated } from '../render/clearcoat';

const FLESH = coated({ color: 0xffffff, vertexColors: true, roughness: 0.6, envMapIntensity: 0.3 }, 0.35, 0.35);
const RAW_BONE = new THREE.MeshStandardMaterial({ color: 0x8a6650, roughness: 0.7 });
/** The cut end of a neck: skin, fat and dark muscle in rings round the spine and windpipe, pointing up from its base at the origin. */
export function neckStump(height: number, scale: number): THREE.Mesh[] {
  const side = new THREE.CylinderGeometry(0.051, 0.055, height, 40, 3, true).translate(0, height / 2, 0);
  const face = new THREE.RingGeometry(0.0005, 0.051, 40, 14).rotateX(-Math.PI / 2).translate(0, height, 0);
  const flesh = mergeGeometries([side, face]);
  const p = flesh.attributes.position, colour = new Float32Array(p.count * 3), c = new THREE.Color(), other = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z) / 0.051, a = Math.atan2(z, x), top = p.getY(i) / height;
    const lump = Math.sin(x * 310 + Math.sin(z * 190) * 2) * Math.sin(z * 270 + Math.sin(x * 230) * 2);
    const pipe = Math.hypot(x, z + 0.022) / 0.011; // the windpipe, at the front
    const sag = -0.006 * (1 - r * r) + lump * 0.0022 * Math.min(1, (1 - r) * 6) - 0.012 * Math.max(0, 1 - pipe * pipe);
    p.setY(i, p.getY(i) + top * (Math.sin(a * 3) * 0.004 + Math.sin(a * 7 + 1) * 0.0025 + (r < 0.995 ? sag : 0)));
    c.setRGB(0.075, 0.006, 0.005).lerp(other.setRGB(0.024, 0.0015, 0.0015), 0.5 + lump * 0.5);
    c.lerp(other.setRGB(0.12, 0.035, 0.02), THREE.MathUtils.smoothstep(r, 0.86, 0.95) * 0.6);
    if (pipe < 1.5) c.lerp(pipe < 0.9 ? other.setRGB(0.004, 0.0005, 0.0005) : other.setRGB(0.17, 0.05, 0.04), pipe < 0.9 ? 1 : 0.6);
    c.toArray(colour, i * 3);
  }
  flesh.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  flesh.computeVertexNormals();
  const spine = new THREE.CylinderGeometry(0.0095, 0.011, 0.012, 9).translate(0, height - 0.007, 0.017);
  return [[flesh, FLESH], [spine, RAW_BONE]].map(([g, m]) => {
    (g as THREE.BufferGeometry).scale(scale, scale, scale);
    const mesh = new THREE.Mesh(g as THREE.BufferGeometry, m as THREE.Material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.shared = true;
    return mesh;
  });
}

/** Raw flesh closing the end of a limb whose torn edge is `rim`, facing `out`, with the ends of its `bones`. */
export function limbStump(rim: THREE.Vector3[], out: THREE.Vector3, bones: number, scale: number): THREE.Mesh[] {
  const N = 32, mid = rim.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(rim.length);
  const u = new THREE.Vector3(1, 0, 0).addScaledVector(out, -out.x).normalize(), w = new THREE.Vector3().crossVectors(out, u);
  // Follow the torn edge round, bridging any gap between its points.
  const pts = rim.map((p) => {
    const d = p.clone().sub(mid), x = d.dot(u), y = d.dot(w);
    return { a: Math.atan2(y, x), r: Math.hypot(x, y), z: d.dot(out) };
  });
  const edge = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2;
    let r = 0, z = 0, sum = 0;
    for (const p of pts) {
      const d = Math.atan2(Math.sin(p.a - a), Math.cos(p.a - a)), k = Math.exp(-d * d * 40) + 1e-9;
      r += p.r * k;
      z += p.z * k;
      sum += k;
    }
    return { r: r / sum, z: z / sum };
  });
  // From inside the sleeve or skin, up its wall, then in across the cut.
  const rings = [[0.95, -0.025], [0.95, 0.001], [0.9, 0.003], [0.8, 0.001], [0.66, -0.002], [0.5, -0.003], [0.34, -0.003], [0.18, -0.002], [0.001, -0.001]];
  const pos: number[] = [], col: number[] = [], idx: number[] = [], c = new THREE.Color(), other = new THREE.Color(), p = new THREE.Vector3();
  rings.forEach(([f, lift], k) => {
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, r = edge[i].r * f, x = Math.cos(a) * r, y = Math.sin(a) * r;
      const lump = Math.sin(x * 330 + Math.sin(y * 210) * 2) * Math.sin(y * 290 + Math.sin(x * 240) * 2);
      const z = edge[i].z * f * f + (lift + (k > 1 ? lump * 0.0028 : 0) + (k === 1 || k === 2 ? Math.sin(a * 7 + x * 90) * 0.0025 : 0)) * scale;
      p.copy(mid).addScaledVector(u, x).addScaledVector(w, y).addScaledVector(out, z);
      pos.push(p.x, p.y, p.z);
      c.setRGB(0.085, 0.007, 0.006).lerp(other.setRGB(0.026, 0.0015, 0.0015), 0.5 + lump * 0.5);
      if (k === 2 || k === 3) c.lerp(other.setRGB(0.16, 0.055, 0.03), k === 2 ? 0.55 : 0.2);
      col.push(c.r, c.g, c.b);
      const j = (i + 1) % N, o = k * N;
      if (k < rings.length - 1) idx.push(o + i, o + j, o + N + i, o + j, o + N + j, o + N + i);
    }
  });
  const flesh = new THREE.BufferGeometry();
  flesh.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  flesh.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  flesh.setIndex(idx);
  flesh.computeVertexNormals();
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), out);
  const made: THREE.Mesh[] = [new THREE.Mesh(flesh, FLESH)];
  for (let b = 0; b < bones; b++) {
    const r = (bones > 1 ? 0.0075 - b * 0.001 : 0.0125) * scale, off = bones > 1 ? (b ? -0.014 : 0.013) * scale : 0;
    const g = new THREE.CylinderGeometry(r * 0.85, r, 0.03 * scale, 9, 1), q = g.attributes.position;
    for (let i = 0; i < q.count; i++) if (q.getY(i) > 0) q.setY(i, q.getY(i) + Math.sin(i * 5.3 + b) * 0.004 * scale); // splintered
    g.computeVertexNormals();
    made.push(new THREE.Mesh(g.applyQuaternion(turn).translate(mid.x + u.x * off, mid.y + u.y * off, mid.z + u.z * off), RAW_BONE));
  }
  for (const m of made) {
    m.castShadow = m.receiveShadow = true;
    m.userData.shared = true;
  }
  return made;
}
