import * as THREE from 'three';

interface Vec { x: number; y: number; z: number }
interface Rot { x: number; y: number; z: number; w: number }

export const UP = new THREE.Vector3(0, 1, 0);
export const tv = (v: Vec, out: THREE.Vector3 = new THREE.Vector3()) => out.set(v.x, v.y, v.z);
export const tq = (q: Rot, out: THREE.Quaternion = new THREE.Quaternion()) => out.set(q.x, q.y, q.z, q.w);
export function clampLength(v: THREE.Vector3, max: number): THREE.Vector3 {
  const l2 = v.lengthSq();
  if (l2 > max * max && l2 > 0) v.multiplyScalar(max / Math.sqrt(l2));
  return v;
}

/** Rotation vector (axis * angle) of a quaternion, shortest arc. */
export function rotationVector(q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
  let { x, y, z, w } = q;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.sqrt(Math.max(0, 1 - w * w));
  if (s < 1e-5) return out.set(2 * x, 2 * y, 2 * z);
  const k = (2 * Math.acos(Math.min(1, w))) / s;
  return out.set(x * k, y * k, z * k);
}

export function randomUnit(out: THREE.Vector3): THREE.Vector3 {
  const u = Math.random() * 2 - 1;
  const a = Math.random() * Math.PI * 2;
  const r = Math.sqrt(1 - u * u);
  return out.set(r * Math.cos(a), u, r * Math.sin(a));
}

/** Rapier interaction groups: membership in the high 16 bits, filter in the low 16. */
export const groups = (membership: number, filter: number) =>
  (((membership & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
