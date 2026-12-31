import { Matrix4, Quaternion, Vector3 } from 'three';
import { solveTwoBone } from './ik.js';

const at = new Vector3();
const up = new Vector3();
const toes = new Vector3();
const side = new Vector3();
const ankle = new Vector3();
const want = new Quaternion();
const now = new Quaternion();
const parent = new Quaternion();
const place = new Quaternion();
const m = new Matrix4();
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Rotation whose Y looks along `y` and whose Z looks along `z`, as close as it can. */
function basis(y, z, out) {
  side.crossVectors(y, z).normalize();
  return out.setFromRotationMatrix(m.makeBasis(side, y, z.crossVectors(side, y)));
}

/** Where the sole of a foot is and which way it looks, in foot space. Read while the character stands. */
export function readSole(body, tip) {
  const foot = body.bones[tip];
  const inverse = foot.getWorldQuaternion(new Quaternion()).invert();
  const facing = body.model.getWorldQuaternion(new Quaternion()).multiply(body.heading);
  const upward = new Vector3(0, 1, 0).applyQuaternion(body.model.getWorldQuaternion(new Quaternion()));
  const ahead = new Vector3(0, 0, 1).applyQuaternion(facing);
  const height = clamp(body.footHeight, 0.03 * body.scale, 0.15 * body.scale);
  const point = new Vector3().addScaledVector(upward, -height).addScaledVector(ahead, 0.045 * body.scale).applyQuaternion(inverse);
  return { point, turn: basis(upward.applyQuaternion(inverse), ahead.applyQuaternion(inverse), new Quaternion()).invert() };
}

/** A foot that stays where it was put. Get it from {@link Ginga#plant}. */
export class Plant {
  /** @internal */
  constructor(body, tip, options) {
    if (tip !== 'leftFoot' && tip !== 'rightFoot') throw new Error(`three-ginga: plant() takes leftFoot or rightFoot, not "${tip}"`);
    this.options = { at: null, normal: null, toes: null, on: null, fadeIn: 0.15, fadeOut: 0.2, ...options };
    this.body = body;
    const s = tip === 'leftFoot' ? 'left' : 'right';
    this.upper = body.bones[`${s}UpperLeg`];
    this.lower = body.bones[`${s}LowerLeg`];
    this.foot = body.bones[tip];
    this.sole = body.soles[tip];
    /** 0 to 1: how much of it is being shown. */
    this.weight = 0;
    /** Metres between the sole and its place, on this frame. */
    this.distance = Infinity;
    /** Whether the leg is long enough from where the character is. */
    this.reachable = false;
    this.released = false;
    this.phase = 0;
    /** @internal The place, in the space of `on`, or of the world. */
    this.point = null;
    this.turn = new Quaternion();
  }

  /** Lets go, over `fadeOut`. */
  release() {
    this.released = true;
  }

  /** @internal Takes the place from the options; what is missing comes from where the foot is now. */
  fix() {
    const o = this.options;
    this.foot.getWorldQuaternion(now);
    at.copy(this.sole.point).applyQuaternion(now).add(ankle.setFromMatrixPosition(this.foot.matrixWorld));
    if (o.at) at.copy(o.at);
    want.copy(now).multiply(want.copy(this.sole.turn).invert());
    up.set(0, 1, 0).applyQuaternion(want);
    toes.set(0, 0, 1).applyQuaternion(want);
    if (o.normal) up.copy(o.normal).normalize();
    if (o.toes) toes.copy(o.toes).normalize();
    // Toes that look straight into the surface have no direction on it.
    if (Math.abs(up.dot(toes)) > 0.98) toes.set(0, Math.abs(up.y) > 0.9 ? 0 : -1, Math.abs(up.y) > 0.9 ? 1 : 0);
    basis(up, toes, this.turn);
    this.point = at.clone();
    if (o.on) {
      o.on.updateWorldMatrix(true, false);
      o.on.worldToLocal(this.point);
      this.turn.premultiply(o.on.getWorldQuaternion(now).invert());
    }
  }

  /** @internal */
  solve(step) {
    const o = this.options;
    if (this.body.gone) {
      this.phase = this.weight = 0;
      return !this.released;
    }
    if (!this.point) this.fix();
    at.copy(this.point);
    place.copy(this.turn);
    if (o.on) {
      o.on.updateWorldMatrix(true, false);
      o.on.localToWorld(at);
      place.premultiply(o.on.getWorldQuaternion(now));
    }
    want.copy(place).multiply(this.sole.turn);
    ankle.copy(this.sole.point).applyQuaternion(want).negate().add(at);
    const hip = side.setFromMatrixPosition(this.upper.matrixWorld);
    const knee = up.setFromMatrixPosition(this.lower.matrixWorld);
    const heel = toes.setFromMatrixPosition(this.foot.matrixWorld);
    const length = hip.distanceTo(knee) + knee.distanceTo(heel);
    this.reachable = hip.distanceTo(ankle) <= length * (this.phase > 0 ? 1.04 : 1.01);
    const wanted = !this.released && this.reachable && this.body.enabled;
    const pace = wanted ? o.fadeIn : o.fadeOut;
    this.phase = clamp(this.phase + (wanted ? 1 : -1) * (pace > 0 ? step / pace : 1), 0, 1);
    this.weight = this.phase * this.phase * (3 - 2 * this.phase);
    if (this.weight > 0) {
      this.foot.getWorldQuaternion(now).slerp(want, this.weight);
      solveTwoBone(this.upper, this.lower, this.foot, ankle, this.weight);
      this.lower.getWorldQuaternion(parent);
      this.foot.quaternion.copy(parent.invert()).multiply(now);
      this.foot.updateWorldMatrix(false, true);
    }
    this.foot.getWorldQuaternion(now);
    this.distance = up.copy(this.sole.point).applyQuaternion(now).add(toes.setFromMatrixPosition(this.foot.matrixWorld)).distanceTo(at);
    return !(this.released && this.phase === 0);
  }
}
