import { Quaternion, Vector3 } from 'three';
import { rotateWorld } from './ik.js';

/** Metres from the bone to the skin that touches the ground, in a 1.75 m adult. */
const THICK = { elbow: 0.05, wrist: 0.032, knee: 0.07, ankle: 0.07 };
/** How fast each part falls, in rad/s². The same gravity, but a shorter part falls faster. */
const FALLS = { arm: 34, forearm: 46, thigh: 24, shin: 30 };
/** How much of its speed a part keeps when it hits the ground. */
const BOUNCE = 0.2;

const a = new Vector3();
const b = new Vector3();
const c = new Vector3();
const axis = new Vector3();
const flat = new Vector3();
const r = new Vector3();
const q = new Quaternion();
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const at = (bone, out) => out.setFromMatrixPosition(bone.matrixWorld);

/** Angle around `k` through `pivot` that brings `point` down to the height `to`, by the shorter way. Without one, to its lowest. */
function tipOver(pivot, point, k, to, most) {
  r.subVectors(point, pivot);
  const along = r.dot(k) * k.y;
  const cos = r.y - along;
  const sin = k.z * r.x - k.x * r.z;
  const size = Math.hypot(cos, sin);
  const level = to - pivot.y - along;
  if (size < 0.01 || cos <= level + 0.004) return 0;
  const middle = Math.atan2(sin, cos);
  if (level <= -size) return clamp(wrap(middle + Math.PI), -most, most);
  const half = Math.acos(clamp(level / size, -1, 1));
  const one = wrap(middle + half);
  const two = wrap(middle - half);
  return clamp(Math.abs(one) < Math.abs(two) ? one : two, -most, most);
}
/** A limb goes down as one: it stops at the first of its ends that touches. */
const first = (x, y) => (x * y <= 0 ? 0 : Math.abs(x) < Math.abs(y) ? x : y);

/** A part that falls: how much of the way it has gone, and how fast. */
class Fall {
  constructor(pull) {
    this.pull = pull;
    this.done = 0;
    this.speed = 0;
    this.angle = null;
  }

  /** Radians to turn on this frame. The way is chosen once, before it is halfway. */
  go(angle, step) {
    if (step > 0 && (this.angle === null || this.done < 0.6)) this.angle = angle;
    const whole = Math.abs(this.angle ?? 0);
    if (whole < 0.02) return 0;
    // It starts slowly, because a limb that stands up straight barely falls.
    this.speed += this.pull * (0.3 + 0.7 * Math.min(1, this.done * 1.6 + 0.15)) * step;
    this.done += (this.speed * step) / whole;
    if (this.done >= 1) {
      this.done = 1;
      this.speed = this.speed > 2.2 ? -this.speed * BOUNCE : 0;
    }
    return this.done * this.angle;
  }
}

/**
 * Somebody who fell and does not freeze. The arms and legs that the animation left in the air go down with their own weight, bounce a little and stop.
 * Get it from {@link Body#rest}.
 */
export class Rest {
  /** @internal */
  constructor(body, { fadeOut = 0.25 } = {}) {
    this.body = body;
    this.fadeOut = fadeOut;
    /** 0 to 1: how much of it is being shown. */
    this.weight = 1;
    this.released = false;
    this.arms = ['left', 'right'].map((s) => ({ upper: body.bones[`${s}UpperArm`], lower: body.bones[`${s}LowerArm`], end: body.bones[`${s}Hand`], swing: new Fall(FALLS.arm), roll: new Fall(FALLS.forearm) }));
    this.legs = ['left', 'right'].map((s) => ({ upper: body.bones[`${s}UpperLeg`], lower: body.bones[`${s}LowerLeg`], end: body.bones[`${s}Foot`], swing: new Fall(FALLS.thigh), open: new Fall(FALLS.shin) }));
  }

  /** Gets up: the pose of the animation comes back, over `fadeOut`. */
  release() {
    this.released = true;
  }

  /** @internal The horizontal axis that swings a limb down, or null when it hangs straight. */
  hinge(from, to, aside) {
    flat.subVectors(to, from);
    const length = flat.length();
    flat.y = 0;
    if (flat.length() < 0.25 * length) {
      if (!aside) return null;
      flat.subVectors(from, aside).setY(0);
    }
    flat.normalize();
    return axis.set(-flat.z, 0, flat.x);
  }

  /** @internal */
  solve(step, ground) {
    const k = this.body.scale;
    if (this.released) this.weight = Math.max(0, this.weight - (this.fadeOut > 0 ? step / this.fadeOut : 1));
    const w = this.weight * this.weight * (3 - 2 * this.weight);
    const falls = this.released ? 0 : step;
    const over = (m) => ground + m * k;
    const spin = (bone, angle) => Math.abs(angle * w) > 0.004 && rotateWorld(bone, q.setFromAxisAngle(axis, angle * w));
    const chest = new Vector3();
    for (const { upper, lower, end, swing, roll } of this.arms) {
      this.hinge(at(upper, a), at(lower, b), at(this.body.bones.chest, chest));
      at(end, c);
      spin(upper, swing.go(first(tipOver(a, b, axis, over(THICK.elbow), 1.1), tipOver(a, c, axis, over(THICK.wrist), 1.1)), falls));
      // The forearm falls to the nearest side, around the upper arm, so the elbow bends as an elbow does.
      axis.subVectors(at(lower, b), at(upper, a)).normalize();
      spin(upper, roll.go(tipOver(b, at(end, c), axis, over(THICK.wrist), 1.9), falls));
    }
    for (const { upper, lower, end, swing, open } of this.legs) {
      at(upper, a);
      at(lower, b);
      at(end, c);
      // A knee that is up with the foot on the ground holds itself.
      if (c.y - ground < 0.12 * k && b.y - ground > 0.2 * k) continue;
      if (this.hinge(a, b, null)) spin(upper, swing.go(first(tipOver(a, b, axis, over(THICK.knee), 0.8), tipOver(a, c, axis, over(THICK.ankle), 0.8)), falls));
      flat.subVectors(at(lower, b), at(upper, a)).normalize();
      r.subVectors(at(end, c), b).normalize();
      const bent = Math.acos(clamp(flat.dot(r), -1, 1));
      if (bent < 0.12) continue;
      // The knee only opens: it never bends to the wrong side.
      axis.crossVectors(r, flat).normalize();
      spin(lower, open.go(clamp(tipOver(b, c, axis, over(THICK.ankle), 2.2), 0, bent * 0.96), falls));
    }
    return !(this.released && this.weight <= 0);
  }
}
