import { Quaternion, Vector3 } from 'three';
import { solveTwoBone } from './ik.js';
import { skinPoints } from './props.js';

/** Which bit of the foot meets the ball: to the inner side, up from the ankle and towards the toes, in metres, for a foot of 0.19 m from ankle to toes. */
export const FOOT_PARTS = {
  instep: [0, -0.015, 0.09],
  inside: [0.035, -0.03, 0.05],
  outside: [-0.035, -0.02, 0.07],
  toe: [0, -0.04, 0.17],
  heel: [0, -0.02, -0.075],
  sole: [0, -0.068, 0.05],
};
const TOES = 0.19;
/** Seconds before the hit in which the limb starts to aim, and after it in which it lets go. */
const AIM = 0.11;
const GO_ON = [0.03, 0.1];
/** Metres per second at which the limb comes in and goes on, in an adult. A fist that came in as fast as a foot would fold the arm first. */
const PACE = { foot: 5.5, hand: 3 };

const centre = new Vector3();
const spot = new Vector3();
const tip = new Vector3();
const move = new Vector3();
const p = new Vector3();
const q = new Quaternion();
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * A foot or a hand that arrives at a point at the right instant, touches the surface without going in, and goes on.
 * It works on the final pose, with the foot already turned as it will be shown: measured before that, the touch comes out a hand away.
 */
export class Strike {
  constructor(body, name, [upper, lower, end]) {
    this.body = body;
    this.upper = body.bones[upper];
    this.lower = body.bones[lower];
    this.end = body.bones[end];
    this.foot = name.endsWith('Foot');
    this.points = skinPoints(body, this.end, this.foot);
    this.place = new Vector3();
    this.direction = new Vector3();
    this.spots = {};
    this.name = name;
    this.reset();
  }

  reset() {
    this.known = false;
    this.front = -Infinity;
  }

  /** The bit that touches, in the space of the foot or hand. */
  spot(part) {
    if (this.spots[part]) return this.spots[part];
    const out = new Vector3();
    if (this.foot) {
      const at = FOOT_PARTS[part];
      if (!at) throw new Error(`three-ginga: strike() takes ${Object.keys(FOOT_PARTS).join(', ')} as part, not "${part}"`);
      // From the frame of the sole (y up, z to the toes) to the one of the bone.
      q.copy(this.body.soles[this.name].turn).invert();
      const world = this.end.getWorldScale(new Vector3()).x;
      let length = 0;
      const ahead = new Vector3(0, 0, 1).applyQuaternion(q);
      for (let i = 0; i < this.points.length; i += 3) length = Math.max(length, p.fromArray(this.points, i).dot(ahead) * world);
      const k = clamp(length / TOES, 0.6 * this.body.scale, 1.6 * this.body.scale) / world;
      out.set(at[0] * (this.name === 'leftFoot' ? -1 : 1), at[1], at[2]).multiplyScalar(k).applyQuaternion(q);
    } else {
      // The knuckles: the far end of the hand without the fingers.
      const finger = this.body.bones[`${this.name.slice(0, -4)}Finger`];
      if (finger) out.copy(this.end.worldToLocal(finger.getWorldPosition(out))).multiplyScalar(0.8);
      else out.copy(this.end.position).setLength(this.end.position.length() * 0.3);
    }
    return (this.spots[part] = out);
  }

  /** @internal Metres between the skin and the surface in the pose being shown. Below zero, it is inside. */
  gap() {
    let nearest = Infinity;
    for (let i = 0; i < this.points.length; i += 3) nearest = Math.min(nearest, p.fromArray(this.points, i).applyMatrix4(this.end.matrixWorld).distanceTo(this.place));
    return nearest - this.radius;
  }

  /** @internal `time`: seconds left until the hit; below zero, seconds since it. */
  solve({ at, radius, time, direction, part, follow = this.foot }, ground) {
    const k = this.body.scale;
    const after = -time;
    const pace = this.foot ? PACE.foot : PACE.hand;
    if (time > AIM || after > GO_ON[0] + GO_ON[1]) {
      this.reset();
      return;
    }
    // The ball leaves on the hit. The limb still ends the blow where the ball was.
    if (time >= 0 || !this.known) {
      if (at.isObject3D) this.place.setFromMatrixPosition((at.updateWorldMatrix(true, false), at.matrixWorld));
      else this.place.copy(at);
      this.known = true;
    }
    if (direction) this.direction.copy(direction);
    else this.direction.set(0, 0, 1).applyQuaternion(this.body.heading).applyQuaternion(this.body.model.getWorldQuaternion(q));
    if (this.direction.lengthSq() < 1e-8) return;
    const d = this.direction.normalize();
    this.radius = radius;
    centre.copy(this.place);
    tip.setFromMatrixPosition(this.end.matrixWorld);
    const m = this.end.matrixWorld;
    move.copy(centre).addScaledVector(d, -radius).sub(spot.copy(this.spot(part)).applyMatrix4(m));
    // Back off until no bit of the skin is inside. A skin that is behind the surface asks for nothing.
    // The toes do not go into the ground: a foot that points down meets the ball a little higher.
    if (ground !== null && this.foot) {
      let low = Infinity;
      for (let i = 0; i < this.points.length; i += 3) low = Math.min(low, p.fromArray(this.points, i).applyMatrix4(m).y);
      move.y += Math.max(0, ground + 0.005 * k - low - move.y);
    }
    let back = -Infinity;
    for (let i = 0; i < this.points.length; i += 3) {
      p.fromArray(this.points, i).applyMatrix4(m).add(move).sub(centre);
      const along = p.dot(d);
      const off = radius * radius - (p.lengthSq() - along * along);
      if (off > 0) back = Math.max(back, along + Math.sqrt(off));
    }
    if (back === -Infinity) back = 0;
    move.addScaledVector(d, (time > 0 ? -Math.min(0.42, time * pace) : follow ? Math.min(0.3, after * pace) : 0) * k - back - 0.003 * k);
    const u = clamp(time > 0 ? 1 - time / AIM : 1 - (after - GO_ON[0]) / GO_ON[1], 0, 1);
    move.multiplyScalar(u * u * (3 - 2 * u)).add(tip);
    // Once it touches, it only goes forward.
    if (after > -0.02 && after < 0.05) {
      const front = move.dot(d);
      if (after > 0 && this.front > front && this.front - front < 0.25 * k) move.addScaledVector(d, this.front - front);
      else this.front = front;
    }
    solveTwoBone(this.upper, this.lower, this.end, move);
  }
}
