import * as THREE from 'three';

/**
 * A second, clear glossy layer over a material: oil on steel, wax on leather, wet blood, tears on an eye.
 * It follows the smooth shape rather than the bumps and scratches underneath, which is what makes it read
 * as a coating. `coat` is how much of it there is, `haze` how blurred its reflections are.
 */
export function coated(params: THREE.MeshPhysicalMaterialParameters, coat: number, haze: number) {
  return new THREE.MeshPhysicalMaterial({ ...params, clearcoat: coat, clearcoatRoughness: haze });
}
