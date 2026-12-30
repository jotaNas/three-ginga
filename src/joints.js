import { Quaternion, Vector3 } from 'three';
import { rotateWorld } from './ik.js';

const DEG = Math.PI / 180;
const a = new Vector3();
const b = new Vector3();
const c = new Vector3();
const upper = new Vector3();
const lower = new Vector3();
const axis = new Vector3();
const q = new Quaternion();
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * How far each joint goes, in degrees from standing with the arms down.
 * Elbow, knee, hip and ankle are means of healthy people from 9 to 44 years old (Soucie et al., CDC, 674 people).
 * Trunk, hip and shoulder have some room on top, because the spine and the shoulder blade help: the angles are read between limbs and trunk.
 * Change them before `add()`, or give `joints: { elbow: 140 }` to `new Ginga()`.
 */
export const JOINT_RANGES = {
  elbow: 148,
  knee: 146,
  hipForward: 128,
  hipBack: 42,
  hipOut: 58,
  hipIn: 38,
  shoulderBack: 58,
  shoulderAcross: 55,
  trunkTwist: 55,
  ankleUp: 28,
  anklePoint: 60,
};

/** Degrees to take off `value`. It starts 10 before the limit and gets harder: a joint has no wall. */
export const excess = (value, most) => {
  const from = most - 10;
  return value <= from ? 0 : value - (from + 11 * (1 - Math.exp(-(value - from) / 11)));
};

const place = (bone, out) => out.setFromMatrixPosition(bone.matrixWorld);
const along = (from, to, out) => place(to, out).sub(place(from, c)).normalize();
const turn = (bone, about, degrees) => rotateWorld(bone, q.setFromAxisAngle(about, degrees * DEG));

/** Side (to the left), up and front of the shoulders or of the hips. */
function frame(left, right, low, high, out) {
  along(right, left, out.side);
  along(low, high, out.up);
  out.up.addScaledVector(out.side, -out.up.dot(out.side)).normalize();
  out.front.crossVectors(out.side, out.up);
  return out;
}
const empty = () => ({ side: new Vector3(), up: new Vector3(), front: new Vector3() });
const hips = empty();
const chest = empty();

/** Brings back what the animation bent too far. A leg that stands is left alone: the floor decides there. */
export function limitJoints(body, ranges, ground) {
  const { bones, scale } = body;
  frame(bones.leftUpperLeg, bones.rightUpperLeg, bones.hips, bones.chest, hips);
  along(bones.rightUpperArm, bones.leftUpperArm, a);
  const twist = Math.atan2(-a.dot(hips.front), a.dot(hips.side)) / DEG;
  const over = excess(Math.abs(twist), ranges.trunkTwist);
  if (over > 0.1 && Math.abs(twist) < 150 && bones.chest !== bones.hips) turn(bones.chest, hips.up, -Math.sign(twist) * over);

  frame(bones.leftUpperArm, bones.rightUpperArm, bones.hips, bones.neck, chest);
  for (const side of ['left', 'right']) {
    const s = side === 'left' ? 1 : -1;
    const arm = bones[`${side}UpperArm`];
    const fore = bones[`${side}LowerArm`];
    along(arm, fore, upper);
    let e = excess(Math.asin(clamp(-upper.dot(chest.front), -1, 1)) / DEG, ranges.shoulderBack);
    if (e > 0.1) {
      turn(arm, axis.crossVectors(upper, chest.front).normalize(), e);
      along(arm, fore, upper);
    }
    e = excess(Math.asin(clamp(-upper.dot(chest.side) * s, -1, 1)) / DEG, ranges.shoulderAcross);
    if (e > 0.1) turn(arm, axis.crossVectors(upper, chest.side).multiplyScalar(s).normalize(), e);
    fold(arm, fore, bones[`${side}Hand`], ranges.elbow);

    const thigh = bones[`${side}UpperLeg`];
    const shin = bones[`${side}LowerLeg`];
    const foot = bones[`${side}Foot`];
    if (ground !== null && place(foot, b).y - ground < 0.13 * scale) continue;
    along(thigh, shin, upper);
    const out = Math.asin(clamp(upper.dot(hips.side) * s, -1, 1)) / DEG;
    e = out > 0 ? excess(out, ranges.hipOut) : excess(-out, ranges.hipIn);
    if (e > 0.1) {
      turn(thigh, axis.crossVectors(upper, hips.side).multiplyScalar(out > 0 ? -s : s).normalize(), e);
      along(thigh, shin, upper);
    }
    const forward = Math.atan2(upper.dot(hips.front), -upper.dot(hips.up)) / DEG;
    if (Math.abs(forward) < 165) {
      e = forward > 0 ? excess(forward, ranges.hipForward) : excess(-forward, ranges.hipBack);
      if (e > 0.1) turn(thigh, hips.side, Math.sign(forward) * e);
    }
    fold(thigh, shin, foot, ranges.knee);
    // The foot against the shin: 0 when it is square, up is positive.
    along(foot, shin, lower);
    foot.getWorldQuaternion(q).multiply(soleTurn.copy(body.soles[`${side}Foot`].turn).invert());
    upper.set(0, 0, 1).applyQuaternion(q);
    const up = 90 - upper.angleTo(lower) / DEG;
    e = up > 0 ? excess(up, ranges.ankleUp) : excess(-up, ranges.anklePoint);
    if (e > 0.1) turn(foot, axis.crossVectors(upper, lower).multiplyScalar(up > 0 ? -1 : 1).normalize(), e);
  }
}
const soleTurn = new Quaternion();

/** Opens a hinge that is folded too much. */
function fold(first, second, end, most) {
  along(first, second, upper);
  along(second, end, lower);
  const e = excess(upper.angleTo(lower) / DEG, most);
  if (e > 0.1) turn(second, axis.crossVectors(lower, upper).normalize(), e);
}
