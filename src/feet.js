import { Quaternion, Vector3 } from 'three';
import { rotateWorld, solveTwoBone } from './ik.js';

/** Metres, in a 1.75 m adult. A foot this close to the ground is on it, and this far from it is in the air. */
const DOWN = 0.02;
const AWAY = 0.042;
/** How far a planted foot may stay from where the animation wants it: standing, before it takes a small step; and moving, before it is dragged. */
const SHIFT = 0.085;
const DRAG = 0.22;
/** The same, in radians, for somebody who turns on the spot. */
const TWIST = 0.42;
const MOST_TWIST = 0.62;
/** How much the hips may go down for both feet to reach their places. */
const SINK = 0.05;
/** Below this speed, in m/s, a person is standing: feet step instead of being dragged. */
const STANDING = 0.5;
/** A foot that comes forward under the body faster than this share of its speed is on its way to the next step, however low it passes. */
const SWINGS = 0.35;
/** How fast a foot goes back to the animation once it leaves the ground, in rad/s of a spring that does not swing. */
const LETS_GO = 15;
/** How much the stride may shrink or grow so that the feet go as fast as the body. */
const STRIDE = [0.75, 1.3];

const hip = new Vector3();
const move = new Vector3();
const ahead = new Vector3();
const facing = new Vector3();
const p = new Vector3();
const q = new Quaternion();
const r = new Quaternion();
const up = new Vector3(0, 1, 0);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smooth = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** A step in place: the foot leaves where it was, goes up a little, and lands where the pose wants it. */
class Step {
  constructor(foot, time, height) {
    this.x = foot.place.x;
    this.z = foot.place.z;
    this.yaw = foot.placedYaw;
    this.time = 0;
    this.lasts = time;
    this.height = height;
  }
}

/**
 * Feet that do not slide. While the animation has a foot on the ground, the foot stays where it landed, whatever the body does above it.
 * Walking and running, the stride opens or closes until the foot on the ground goes back as fast as the body goes forward.
 * On the spot, somebody who turns or shifts takes a small step. The hips go down by what the legs ask for.
 */
export class Feet {
  constructor(body) {
    const k = body.scale;
    const height = clamp(body.footHeight, 0.03 * k, 0.15 * k);
    this.body = body;
    this.feet = ['left', 'right'].map((side, i) => {
      // From the frame of the sole (y up, z to the toes) to the one of the bone.
      const frame = body.soles[`${side}Foot`].turn.clone().invert();
      const at = (z) => new Vector3(0, -height, z * k).applyQuaternion(frame);
      return {
        limb: i + 2,
        upper: body.bones[`${side}UpperLeg`],
        lower: body.bones[`${side}LowerLeg`],
        foot: body.bones[`${side}Foot`],
        heel: at(-0.065),
        ball: at(0.1),
        toes: new Vector3(0, 0, 1).applyQuaternion(frame),
        ankle: new Vector3(),
        contact: new Vector3(),
        goal: new Vector3(),
        place: new Vector3(),
        offset: new Vector3(),
        drift: new Vector3(),
      };
    });
    this.from = new Vector3();
    this.velocity = new Vector3();
    this.reset();
  }

  /** The model was scaled. */
  resize(r) {
    for (const f of this.feet) {
      f.heel.multiplyScalar(r);
      f.ball.multiplyScalar(r);
    }
  }

  reset() {
    this.known = false;
    this.velocity.set(0, 0, 0);
    this.sink = 0;
    /** How fast the foot on the ground goes back, against how fast the body goes forward. 1 is a stride that fits. */
    this.pace = 1;
    for (const f of this.feet) Object.assign(f, { planted: false, onBall: true, placedYaw: 0, spin: 0, turning: 0, rise: 0, step: null, floor: 0, along: NaN, low: false, swings: false }), f.offset.set(0, 0, 0), f.drift.set(0, 0, 0);
  }

  /** @internal Where the animation has the foot: its lowest point, how high, and where the toes point. */
  read(f, ground) {
    f.foot.getWorldQuaternion(q);
    f.ankle.setFromMatrixPosition(f.foot.matrixWorld);
    f.contact.copy(f.ball).applyQuaternion(q).add(f.ankle);
    p.copy(f.heel).applyQuaternion(q).add(f.ankle);
    f.lowBall = f.contact.y <= p.y;
    if (!f.lowBall) f.contact.copy(p);
    p.copy(f.toes).applyQuaternion(q);
    f.yaw = Math.atan2(p.x, p.z);
    // Few characters step exactly at the height of the ground: count from the lowest the foot has been lately.
    const height = f.contact.y - ground;
    const k = this.body.scale;
    f.floor = clamp(height < f.floor ? height : f.floor + (height - f.floor) * this.leak, -0.04 * k, 0.05 * k);
    f.height = height - f.floor;
  }

  /** @internal `busy`: legs that something else is moving on this frame. */
  solve(step, ground, busy) {
    const { body, feet } = this;
    const { hips } = body.bones;
    const k = body.scale;
    if (step <= 0) return;
    hip.setFromMatrixPosition(hips.matrixWorld);
    if (!this.known || hip.distanceTo(this.from) > 0.5 * k) {
      this.reset();
      this.known = true;
      this.from.copy(hip);
      for (const f of feet) this.leak = 1, this.read(f, ground);
      return;
    }
    move.subVectors(hip, this.from).setY(0).multiplyScalar(1 / step);
    this.from.copy(hip);
    this.velocity.lerp(move, 1 - Math.exp(-step * 10));
    const speed = this.velocity.length() / k;
    ahead.copy(this.velocity).normalize();
    this.leak = 1 - Math.exp(-step * 0.5);
    for (const f of feet) this.read(f, ground);
    // Sitting, lying or in the air for a long time: the feet have another job.
    const stands = hip.y - ground > 0.55 * k;
    facing.set(0, 0, 1).applyQuaternion(body.heading).applyQuaternion(body.model.getWorldQuaternion(q)).setY(0).normalize();
    const straight = Math.max(0, facing.dot(ahead)) ** 2;
    const wide = 1 + (clamp(1 / this.pace, ...STRIDE) - 1) * smooth((speed - STANDING) / 0.7) * straight * (stands ? 1 : 0);

    for (const f of feet) {
      // How far ahead of the hips the foot is, and how fast that goes back while it is down.
      const along = p.subVectors(f.contact, hip).dot(ahead);
      const comes = f.sameEnd === f.lowBall ? (along - f.along) / step : 0;
      f.swings = speed > STANDING && comes > SWINGS * speed * k;
      const low = f.height < DOWN * k && !f.swings;
      if (low && f.low && f.sameEnd === f.lowBall && speed > 0.8 && straight > 0.8) {
        const seen = -comes / (speed * k);
        if (seen > 0.3 && seen < 1.9) this.pace += (seen - this.pace) * (1 - Math.exp(-step * 3));
      }
      f.along = along;
      f.low = low;
      f.sameEnd = f.lowBall;
      const shift = p.subVectors(f.ankle, hip).dot(ahead) * (wide - 1);
      f.ankle.addScaledVector(ahead, shift);
      f.contact.addScaledVector(ahead, shift);
      f.shift = shift;
    }

    feet.forEach((f, i) => this.place(f, feet[1 - i], step, speed, !stands || busy[f.limb]));

    // Where each ankle goes, turned around the place where the foot touches.
    let sink = 0;
    for (const f of feet) {
      const s = Math.sin(f.spin);
      const c = Math.cos(f.spin);
      const x = f.ankle.x - f.contact.x;
      const z = f.ankle.z - f.contact.z;
      f.goal.set(f.contact.x + x * c + z * s + f.offset.x, f.ankle.y + f.rise, f.contact.z - x * s + z * c + f.offset.z);
      p.setFromMatrixPosition(f.upper.matrixWorld);
      const leg = (p.distanceTo(move.setFromMatrixPosition(f.lower.matrixWorld)) + move.distanceTo(ahead.setFromMatrixPosition(f.foot.matrixWorld))) * 0.992;
      const flat = Math.hypot(f.goal.x - p.x, f.goal.z - p.z);
      sink = Math.max(sink, flat < leg ? p.y - f.goal.y - Math.sqrt(leg * leg - flat * flat) : SINK * k);
    }
    sink = clamp(sink, 0, SINK * k);
    this.sink += (sink - this.sink) * (1 - Math.exp(-step * (sink > this.sink ? 34 : 9)));
    if (this.sink > 0.0008 * k) {
      hips.getWorldPosition(p);
      p.y -= this.sink;
      hips.parent.worldToLocal(p);
      hips.position.copy(p);
      hips.updateWorldMatrix(false, true);
    }
    for (const f of feet) {
      if (this.sink < 0.0008 * k && Math.abs(f.offset.x) + Math.abs(f.offset.z) + Math.abs(f.shift) + f.rise + Math.abs(f.spin) * k < 0.0015 * k) continue;
      if (Math.abs(f.spin) > 0.004) rotateWorld(f.foot, r.setFromAxisAngle(up, f.spin));
      solveTwoBone(f.upper, f.lower, f.foot, f.goal);
    }
  }

  /** @internal Decides whether the foot is down, and how far from the animation it has to be to stay there. */
  place(f, other, step, speed, free) {
    const k = this.body.scale;
    f.rise = 0;
    // Back to the animation without a jump, from the speed it has.
    const letGo = (pace = LETS_GO) => {
      const e = Math.exp(-pace * step);
      for (const axis of ['x', 'z']) {
        const j = f.drift[axis] + f.offset[axis] * pace;
        f.offset[axis] = (f.offset[axis] + j * step) * e;
        f.drift[axis] = (f.drift[axis] - j * pace * step) * e;
      }
      const j = f.turning + f.spin * pace;
      f.spin = (f.spin + j * step) * e;
      f.turning = (f.turning - j * pace * step) * e;
    };
    const land = () => {
      f.planted = true;
      f.onBall = f.lowBall;
      f.place.copy(f.contact).add(f.offset);
      f.placedYaw = f.yaw + f.spin;
    };
    if (free) {
      f.planted = false;
      f.step = null;
      letGo(20);
      return;
    }
    if (f.step) {
      const s = f.step;
      s.time += step;
      const u = Math.min(1, s.time / s.lasts);
      // Up first, then across.
      const left = 1 - smooth((u - 0.14) / 0.72);
      f.offset.set((s.x - f.contact.x) * left, 0, (s.z - f.contact.z) * left);
      f.spin = wrap(s.yaw - f.yaw) * left;
      // It leaves and lands gently: a leg that is almost straight bends a lot at the knee for a little height.
      f.rise = Math.max(0, s.height * Math.sin(Math.PI * u) ** 2 - Math.max(0, f.height));
      if (u >= 1) {
        f.step = null;
        f.offset.set(0, 0, 0);
        f.drift.set(0, 0, 0);
        f.spin = 0;
        f.turning = 0;
        f.rise = 0;
        land();
      }
      return;
    }
    if (f.planted && (f.height > AWAY * k || f.swings)) f.planted = false;
    if (!f.planted) {
      if (f.height < DOWN * k && !f.swings) land();
      else letGo();
      return;
    }
    if (f.onBall !== f.lowBall) {
      // The weight goes from the heel to the ball of the foot, which does not move.
      f.onBall = f.lowBall;
      f.place.copy(f.contact).add(f.offset);
    }
    f.drift.copy(f.offset);
    f.offset.subVectors(f.place, f.contact).setY(0);
    f.drift.subVectors(f.offset, f.drift).multiplyScalar(1 / step).clampLength(0, 4 * k);
    f.turning = clamp((wrap(f.placedYaw - f.yaw) - f.spin) / step, -8, 8);
    f.spin = wrap(f.placedYaw - f.yaw);
    const far = f.offset.length();
    const standing = speed < STANDING;
    if (standing && (far > SHIFT * k || Math.abs(f.spin) > TWIST) && !other.step && (other.planted || f.height > DOWN * k)) {
      f.step = new Step(f, 0.27 - 0.1 * speed, (0.035 + Math.min(0.05, (far / k) * 0.22 + Math.abs(f.spin) * 0.03)) * k);
      return;
    }
    const most = DRAG * k;
    if (far > most) {
      f.offset.multiplyScalar(most / far);
      f.place.copy(f.contact).add(f.offset);
    }
    if (Math.abs(f.spin) > MOST_TWIST) {
      f.spin = Math.sign(f.spin) * MOST_TWIST;
      f.placedYaw = f.yaw + f.spin;
    }
  }
}

/** Measures how much the feet slide in the pose being shown. */
export class SlideMeter {
  constructor(body) {
    this.reader = new Feet(body);
    this.before = [null, null];
    this.hips = null;
  }

  /** Metres the feet that are on the ground moved over it since the last call. The worst of the two. */
  measure(ground) {
    let most = 0;
    const { hips } = this.reader.body.bones;
    hip.setFromMatrixPosition(hips.matrixWorld);
    move.copy(this.hips ?? hip).sub(hip).negate().setY(0);
    this.hips = (this.hips ?? new Vector3()).copy(hip);
    const pace = move.length();
    this.reader.leak = 0.01;
    this.reader.feet.forEach((f, i) => {
      this.reader.read(f, ground);
      const was = this.before[i];
      // A foot that passes low, faster than the body, is on its way to the next step.
      const x = was ? f.contact.x - was.x : 0;
      const z = was ? f.contact.z - was.z : 0;
      const swings = pace > 0 && (x * move.x + z * move.z) / pace > pace * (1 + SWINGS);
      const down = f.height < DOWN * this.reader.body.scale && !swings;
      if (down && was?.down && was.ball === f.lowBall) most = Math.max(most, Math.hypot(x, z));
      this.before[i] = { down, ball: f.lowBall, x: f.contact.x, z: f.contact.z };
    });
    return most;
  }
}
