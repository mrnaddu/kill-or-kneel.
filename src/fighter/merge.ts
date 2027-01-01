import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Merge a node's direct child meshes into one mesh per material: every separate
 * mesh is a draw call (two with shadows), and a fighter is built from ~190 of them.
 * Returns the new geometries so the caller can dispose them.
 */
export function mergeChildMeshes(parent: THREE.Object3D): THREE.BufferGeometry[] {
  const byMat = new Map<THREE.Material, THREE.Mesh[]>();
  for (const c of parent.children) {
    if (!(c instanceof THREE.Mesh) || c instanceof THREE.SkinnedMesh || Array.isArray(c.material) || c.children.length) continue;
    c.updateMatrix();
    if (c.matrix.determinant() <= 0) continue; // mirrored: baking would flip the winding
    const list = byMat.get(c.material) ?? [];
    list.push(c);
    byMat.set(c.material, list);
  }
  const made: THREE.BufferGeometry[] = [];
  for (const [mat, list] of byMat) {
    if (list.length < 2) continue;
    const tinted = list.some((m) => m.geometry.attributes.color);
    const geos = list.map((m) => {
      const src = m.geometry as THREE.BufferGeometry;
      const g = src.clone();
      if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
      for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal' && n !== 'uv' && n !== 'color') g.deleteAttribute(n);
      if (tinted && !g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(g.attributes.position.count * 2, 2));
      return g.applyMatrix4(m.matrix);
    });
    const geo = mergeGeometries(geos);
    for (const g of geos) g.dispose();
    if (!geo) continue;
    const merged = new THREE.Mesh(geo, mat);
    merged.castShadow = list.some((m) => m.castShadow);
    merged.receiveShadow = list.some((m) => m.receiveShadow);
    merged.userData.shared = list.every((m) => m.userData.shared);
    for (const m of list) {
      parent.remove(m);
      m.geometry.dispose();
    }
    parent.add(merged);
    made.push(geo);
  }
  return made;
}
