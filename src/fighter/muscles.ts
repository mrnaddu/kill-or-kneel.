import type RAPIER from '@dimforge/rapier3d';
import * as THREE from 'three';
import { clampLength, rotationVector, tq, tv } from '../core/util';

const srQ = new THREE.Quaternion(), srE = new THREE.Quaternion(), srW = new THREE.Vector3(), srV = new THREE.Vector3();

/**
 * Drives a body's angular velocity toward a target orientation with an
 * acceleration cap: a muscle with limited strength, not a teleport.
 */
export function servoRot(rb: RAPIER.RigidBody, target: THREE.Quaternion, gain: number, maxAcc: number, dt: number, maxW = 22, lead?: THREE.Vector3) {
  const q = tq(rb.rotation(), srQ);
  srE.copy(target).multiply(q.invert());
  const wDes = rotationVector(srE, srW).multiplyScalar(gain);
  if (lead) wDes.add(lead); // already moving with the target, so it does not trail behind
  clampLength(wDes, maxW);
  const w = tv(rb.angvel(), srV);
  const dw = clampLength(wDes.sub(w), maxAcc * dt);
  rb.setAngvel(w.add(dw), true);
}

/** Muscle and tendon: follows a goal with some give, so it lags, runs a little past and settles. */
export class Give {
  at = 0;
  speed = 0;
  private readonly w: number;
  private readonly damp: number;
  constructor(hz: number, damp: number) {
    this.w = hz * Math.PI * 2;
    this.damp = damp;
  }
  to(goal: number, dt: number) {
    this.speed += (this.w * this.w * (goal - this.at) - 2 * this.damp * this.w * this.speed) * dt;
    return (this.at += this.speed * dt);
  }
}

// How far joints go, in radians: pitch (+ leans back or lifts the leg), turn, roll.
export const SPINE_LO = [-0.95, -0.5, -0.4], SPINE_HI = [0.3, 0.5, 0.4];
export const HIP_L_LO = [-0.3, -0.35, -0.7], HIP_L_HI = [1.9, 0.6, 0.2], HIP_R_LO = [-0.3, -0.6, -0.2], HIP_R_HI = [1.9, 0.35, 0.7];
export const KNEE_LO = [-2.3, -9, -9], KNEE_HI = [0, 9, 9];
export const ANKLE_LO = [-0.85, -0.3, -0.35], ANKLE_HI = [0.4, 0.3, 0.35];
export const NECK_LO = [-0.75, -1.2, -0.6], NECK_HI = [0.6, 1.2, 0.6];
export const ARM_L_LO = [-0.9, -1.2, -1.9], ARM_L_HI = [2.7, 1.2, 0.25], ARM_R_LO = [-0.9, -1.2, -0.25], ARM_R_HI = [2.7, 1.2, 1.9];
export const ELBOW_LO = [0.05, -9, -9], ELBOW_HI = [2.4, 9, 9];
