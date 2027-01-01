/**
 * Body proportions of a 1.75 m adult, in metres. The physics ragdoll (fighter.ts),
 * the rigged model (model.ts) and the clothes (outfit.ts) all read from here, so
 * hitboxes, bones and armour can't drift apart.
 */

/** Pelvis centre above the ground when standing straight. */
export const PELVIS_Y = 0.9;
/** Joints in the pelvis frame. */
export const WAIST = 0.08;
export const HIP_X = 0.095;
export const HIP_Y = -0.04;
/** Joints in the torso frame. */
export const TORSO_BOTTOM = -0.22;
export const TORSO_TOP = 0.25;
export const SHOULDER_X = 0.2;
export const SHOULDER_Y = 0.205;
/** Neck joint in the head frame. */
export const HEAD_BOTTOM = -0.19;
/** Half the thigh (hip to knee), and the shin's joints in its own frame. */
export const THIGH_HALF = 0.195;
export const KNEE = 0.19;
export const ANKLE = -0.19;
export const SOLE = -0.28;
/** Shoulder to elbow, elbow to wrist, wrist to the middle of a closed fist. */
export const UPPER_ARM = 0.32;
export const FOREARM = 0.285;
export const WRIST_TO_GRIP = 0.082;

/** Rest heights of the body parts. */
export const TORSO_Y = PELVIS_Y + WAIST - TORSO_BOTTOM;
export const HEAD_Y = TORSO_Y + TORSO_TOP - HEAD_BOTTOM;
export const THIGH_Y = PELVIS_Y + HIP_Y - THIGH_HALF;
export const SHIN_Y = THIGH_Y - THIGH_HALF - KNEE;
