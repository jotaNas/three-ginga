import { Quaternion, Vector3 } from 'three';

/**
 * Highest angular acceleration each kind of bone may have, in rad/s².
 * A torso is heavy and a hand is light, so a sudden change of clip reaches them at different speeds.
 */
export const ANGULAR_LIMITS = { core: 190, neck: 75, head: 120, leg: 330, foot: 700, shoulder: 260, arm: 380, other: 620 };

/**
 * Highest angular speed of each joint of the arm, in rad/s, relative to the bone above it. The joints add up: together they still give a fast throw.
 * Without a ceiling, a quick change of pose spins an arm at more than 100 rad/s for a frame or two, which reads as a glitch and not as speed.
 */
export const SPEED_LIMITS = { upperArm: 15, lowerArm: 18, hand: 12 };

export function speedFor(name) {
  const n = name.toLowerCase();
  if (/hand|wrist/.test(n)) return SPEED_LIMITS.hand;
  if (/lowerarm|forearm|elbow/.test(n)) return SPEED_LIMITS.lowerArm;
  if (/arm/.test(n)) return SPEED_LIMITS.upperArm;
  return Infinity;
}

export function limitFor(name) {
  const n = name.toLowerCase();
  if (/neck/.test(n)) return ANGULAR_LIMITS.neck;
  if (/head/.test(n)) return ANGULAR_LIMITS.head;
  if (/hips|pelvis|spine|chest/.test(n)) return ANGULAR_LIMITS.core;
  if (/foot|toe|ankle/.test(n)) return ANGULAR_LIMITS.foot;
  if (/shoulder|clavicle/.test(n)) return ANGULAR_LIMITS.shoulder;
  if (/leg|thigh|calf|shin/.test(n)) return ANGULAR_LIMITS.leg;
  if (/arm|hand|wrist/.test(n)) return ANGULAR_LIMITS.arm;
  return ANGULAR_LIMITS.other;
}

const qa = new Quaternion();
const qb = new Quaternion();
const identity = new Quaternion();
const rot = new Vector3();
const acc = new Vector3();
const raw = new Vector3();
const change = new Vector3();
/** No joint of a person goes faster than this, in rad/s. What does is a glitch, however many frames it lasts. In the arm, it is twice the ceiling. */
const HUMAN = 45;
/** Below this, in rad/s, the usual limits are enough. */
const SLOW = 6;
/** A speed that keeps this share of its highest from one frame to the next is one that lasts. */
const LASTS = 0.97;
/** Frames longer than this, in seconds, are too few to tell a strike by its second one: it is already over. */
export const LONG = 1 / 25;
/** Even a real strike has weight: how many times the usual acceleration it may have. */
const KICK = 4;

/** Rotation vector (axis times angle) of a quaternion, by the short way round. */
function toVector(q, out) {
  const s = q.w < 0 ? -1 : 1;
  const sin = Math.hypot(q.x, q.y, q.z);
  const k = sin < 1e-6 ? 2 * s : ((2 * Math.atan2(sin, q.w * s)) / sin) * s;
  return out.set(q.x * k, q.y * k, q.z * k);
}
function fromVector(w, out) {
  const angle = w.length();
  const k = angle < 1e-6 ? 0.5 : Math.sin(angle / 2) / angle;
  return out.set(w.x * k, w.y * k, w.z * k, Math.cos(angle / 2));
}

/**
 * Keeps one bone from jumping. The animation says where the bone should be; the bone gets there with a limited acceleration,
 * and whatever is still missing fades in about a tenth of a second. While nothing jumps, it adds no delay at all.
 *
 * A punch and a change of clip both look like a jump on their first frame. The second frame tells them apart: a punch is still going,
 * at the same speed or more, and a change of clip is over. A pose that a program eases into is in between: it starts at its fastest and only slows down.
 * So a speed is let through when it lasts or grows, until the bone is slow again. Everything else keeps the usual limits.
 */
export class RotationInertia {
  constructor(limit, speed = Infinity) {
    this.limit = limit;
    this.speed = speed;
    this.ready = false;
    this.shown = new Quaternion();
    this.offset = new Quaternion();
    this.velocity = new Vector3();
    /** The animation: where it was and how fast it went. */
    this.from = new Quaternion();
    this.pace = new Vector3();
    this.peak = 0;
    this.trusted = false;
  }

  reset() {
    this.ready = false;
  }

  /** Whether the animation was already moving this bone on the last frame. */
  get moving() {
    return this.ready && this.pace.lengthSq() > SLOW * SLOW;
  }

  /**
   * Reads the wanted rotation from `q` and replaces it with the one to show. `loose` multiplies both limits, for a blow that must land hard.
   * `strike`: true when the game says that this bone is striking, false when it says that it is not, undefined to find out from the movement.
   */
  apply(q, dt, fade, loose = 1, strike = undefined) {
    if (!this.ready) {
      this.ready = true;
      this.velocity.set(0, 0, 0);
      this.offset.identity();
      this.shown.copy(q);
      this.from.copy(q);
      this.pace.set(0, 0, 0);
      this.trusted = false;
      return;
    }
    toVector(qb.copy(this.from).invert().premultiply(q), raw).multiplyScalar(1 / dt);
    this.from.copy(q);
    const now = raw.length();
    const human = Math.min(HUMAN, 2 * this.speed);
    const same = change.subVectors(raw, this.pace).length() < 0.6 * Math.max(now, this.pace.length());
    const step = this.limit * loose * dt;
    // Where a strike ends belongs to it: it stops at once.
    const landing = this.trusted && now < this.pace.length();
    if (!same || now < SLOW) {
      this.trusted = false;
      this.peak = now;
    } else {
      if (now >= this.peak * LASTS) this.trusted = this.trusted || this.peak > SLOW;
      this.peak = Math.max(this.peak, now);
    }
    const through = strike ?? (this.trusted || landing);
    this.pace.copy(raw);
    // What is let through does not count against the limit. Without a strike nothing is, and the bone starts the next one from the speed it has.
    if (through) change.subVectors(raw.clampLength(0, human), this.velocity).clampLength(0, KICK * step);
    else change.set(0, 0, 0);
    const real = through ? raw.length() : 0;
    // Once the speed is known to be real, what the first frame held back comes quickly.
    this.offset.slerp(identity, 1 - (real > SLOW ? fade * 0.6 : fade));
    qa.copy(this.offset).multiply(q).normalize();
    toVector(qb.copy(this.shown).invert().premultiply(qa), rot);
    change.add(this.velocity).multiplyScalar(dt);
    acc.subVectors(rot, change);
    const most = this.limit * loose * dt * dt;
    const size = acc.length();
    const fast = Math.max(this.speed * loose, Math.min(1.3 * real, human)) * dt;
    if (size > most || rot.lengthSq() > fast * fast) {
      if (size > most) rot.copy(change).addScaledVector(acc, most / size);
      if (rot.lengthSq() > fast * fast) rot.setLength(fast);
      qa.copy(fromVector(rot, qb)).multiply(this.shown).normalize();
      this.offset.copy(q).invert().premultiply(qa).normalize();
    }
    this.velocity.copy(rot).multiplyScalar(1 / dt);
    this.shown.copy(qa);
    q.copy(qa);
  }
}
