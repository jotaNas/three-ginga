import { Quaternion, Vector3 } from 'three';

const root = new Vector3();
const joint = new Vector3();
const end = new Vector3();
const goal = new Vector3();
const u = new Vector3();
const v = new Vector3();
const axis = new Vector3();
const endWorld = new Quaternion();
const parentWorld = new Quaternion();
const world = new Quaternion();
const turn = new Quaternion();
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Applies a world-space rotation to a bone. */
export function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(parentWorld);
  bone.getWorldQuaternion(world).premultiply(q);
  bone.quaternion.copy(parentWorld.invert()).multiply(world);
  bone.updateWorldMatrix(false, true);
}

/**
 * Two-bone IK. Moves `tip` to `target` by bending the middle joint, keeps the direction the elbow or knee was already pointing,
 * and leaves the world orientation of the hand or foot untouched.
 * @param {import('three').Object3D} upper shoulder or hip bone
 * @param {import('three').Object3D} lower elbow or knee bone
 * @param {import('three').Object3D} tip wrist or ankle bone
 * @param {Vector3} target world position
 * @param {number} [weight] 0 leaves the pose alone, 1 goes all the way
 */
export function solveTwoBone(upper, lower, tip, target, weight = 1) {
  if (weight <= 0) return;
  root.setFromMatrixPosition(upper.matrixWorld);
  joint.setFromMatrixPosition(lower.matrixWorld);
  end.setFromMatrixPosition(tip.matrixWorld);
  goal.copy(target);
  if (weight < 1) goal.lerpVectors(end, target, weight);
  tip.getWorldQuaternion(endWorld);

  const l1 = root.distanceTo(joint);
  const l2 = joint.distanceTo(end);
  const now = root.distanceTo(end);
  // A model shrunk to nothing has no limb to bend.
  if (!(l1 > 1e-7 && l2 > 1e-7)) return;
  const want = clamp(root.distanceTo(goal), Math.abs(l1 - l2) + 1e-3 * (l1 + l2), (l1 + l2) * 0.999);
  const bend = (d) => Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));

  u.subVectors(joint, root);
  v.subVectors(end, joint);
  axis.crossVectors(u, v);
  // A perfectly straight limb has no bending plane: take any axis across it.
  const flat = 1e-6 * (l1 * l2) ** 2;
  if (axis.lengthSq() < flat) axis.set(-u.z, 0, u.x);
  if (axis.lengthSq() < 1e-6 * l1 * l1) axis.set(1, 0, 0);
  axis.normalize();
  rotateWorld(lower, turn.setFromAxisAngle(axis, bend(now) - bend(want)));

  end.setFromMatrixPosition(tip.matrixWorld);
  u.subVectors(end, root).normalize();
  v.subVectors(goal, root).normalize();
  rotateWorld(upper, turn.setFromUnitVectors(u, v));

  lower.getWorldQuaternion(parentWorld);
  tip.quaternion.copy(parentWorld.invert()).multiply(endWorld);
  tip.updateWorldMatrix(false, true);
}
