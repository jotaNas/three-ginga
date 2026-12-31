import { Matrix4, Quaternion, Vector3 } from 'three';
import { rotateWorld, solveTwoBone } from './ik.js';
import { normaliseBoneName } from './rig.js';
import { Floor, Part, Round } from './surface.js';

/** How fast a hold gives in when it would put an arm inside a body: per second for the pair, and share per frame for each hand. */
const GIVE_IN = 7;
const GIVE_IN_HAND = 0.12;
const UP = new Vector3(0, 1, 0);
const v = new Vector3();
const w = new Vector3();
const meet = new Vector3();
const raw = new Vector3();
const face = new Vector3();
const w1 = new Vector3();
const q = new Quaternion();
const ONE = new Quaternion();
const rolled = new Quaternion();
const facing = new Quaternion();
/** Radians a forearm rolls to either side. */
const ROLL = 1.7;
/** Times per second a handshake goes up and down. */
const PUMP = 2;
/** Metres around the middle of the palm where its flesh is measured. */
const CUSHION = 0.03;
/** Where the web is, from the knuckle of the index, 0, to the thumb, 1. */
const WEB = 0.6;
/** Metres from the back of the other hand to the bone of the thumb. */
const PAD = 0.017;
/** Radians each hand points down in a handshake. */
const TILT = 0.42;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smooth = (x) => x * x * (3 - 2 * x);

/** One hand of one character: where its palm is, which way it faces and how far it goes. */
class Palm {
  constructor(body, tip) {
    const side = tip === 'leftHand' ? 'left' : tip === 'rightHand' ? 'right' : null;
    if (!side) throw new Error(`three-ginga: hold() and touch() take leftHand or rightHand, not "${tip}"`);
    const { bones, scale } = body;
    this.body = body;
    this.limb = side === 'left' ? 0 : 1;
    this.upper = bones[`${side}UpperArm`];
    this.lower = bones[`${side}LowerArm`];
    this.hand = bones[tip];
    const size = this.hand.getWorldScale(v).x;
    /** Finger bones, from the knuckle out, without the thumb. */
    this.fingers = [];
    /** The thumb is not closed: it only gets out of the way. */
    this.thumb = [];
    const first = {};
    this.hand.traverse((b) => {
      const name = normaliseBoneName(b.name).slice(side.length);
      if (/thumb/.test(name)) this.thumb.push(b);
      const found = /index|middle|ring|pinky|little/.exec(name)?.[0];
      if (!found || b === this.hand) return;
      this.fingers.push(b);
      // The knuckles do not move when the fingers bend, so this can be read in any pose.
      if (!first[found]) first[found] = knuckle(b, this.hand);
    });
    const index = first.index;
    const last = first.pinky ?? first.little ?? first.ring;
    const middle = first.middle ?? (index && last ? index.clone().add(last).multiplyScalar(0.5) : null);
    const finger = bones[`${side}Finger`];
    /** From the wrist to the knuckles, in hand space. */
    this.along = middle?.clone() ?? (finger ? this.hand.worldToLocal(new Vector3().setFromMatrixPosition(finger.matrixWorld)).multiplyScalar(0.8) : this.hand.position.clone().setLength((0.09 * scale) / size));
    /** Out of the palm, in hand space. Null when the rig has no fingers to tell. */
    this.normal = null;
    if (index && last && index.distanceToSquared(last) > 1e-12) {
      this.normal = new Vector3().subVectors(index, last).cross(this.along).normalize();
      if (side === 'left') this.normal.negate();
    }
    /** The spot of the palm that touches, in hand space, on the skin. */
    this.spot = this.along.clone().multiplyScalar(0.72);
    if (this.normal) this.spot.addScaledVector(this.normal, thickness(body.self.arms[this.limb].skin, this.spot, this.normal, (0.016 * scale) / size, (0.03 * scale) / size));
    /** The middle of the palm, whatever the spot that touches. */
    this.middle = this.spot.clone();
    /** Where the skin between the thumb and the index finger is, in hand space, on the plane of the palm. */
    this.web = null;
    if (this.normal && this.thumb.length > 1) {
      const root = knuckle(this.thumb[1], this.hand);
      this.web = index.clone().lerp(root, WEB);
      // The base of the thumb stands out of the palm: two hands that lock meet there first.
      const plump = thickness(body.self.arms[this.limb].skin, this.along.clone().multiplyScalar(0.55).lerp(root, 0.35), this.normal, this.spot.dot(this.normal), (CUSHION * scale) / size, 0.9);
      this.web.addScaledVector(this.normal, Math.max(plump, this.spot.dot(this.normal)) - this.web.dot(this.normal));
    }
    /** Knuckles and bones of index, middle, ring and little finger, for fingers between fingers. */
    this.row = ['index', 'middle', 'ring', first.pinky ? 'pinky' : 'little'].map((n) => ({ at: first[n], bones: this.fingers.filter((f) => normaliseBoneName(f.name).slice(side.length).includes(n)).slice(0, 3) }));
    this.threads = this.row.map(() => [new Quaternion(), new Quaternion(), new Quaternion()]);
    /** Radians the hand turns on the plane of the palm. */
    this.twisted = 0;
    this.pressed = this.thumb.map(() => new Quaternion());
    this.wrist = new Vector3();
    this.shoulder = new Vector3();
    this.point = new Vector3();
    this.out = new Vector3();
    /** How far the hold takes this palm from where the animation has it. */
    this.shift = new Vector3();
    /** What is left of it after the hand turned. */
    this.trim = new Vector3();
    /** What it took to meet the other palm again, after the self-contact. */
    this.last = new Vector3();
    this.turned = new Quaternion();
    /** Which way the hold left the hand, before the self-contact. */
    this.faced = new Quaternion();
    /** The turn that takes it back there, followed gently. */
    this.regained = new Quaternion();
    this.roll = 0;
    /** Radians the elbow turns to keep the forearm out of the body. */
    this.swung = 0;
    /** Where the hold left the palm, before the self-contact. */
    this.goal = new Vector3();
    /** What the other hand cannot go into: the palm as a flat box, in hand space. */
    this.across = new Vector3();
    this.wide = 0;
    this.back = 0;
    if (this.normal) {
      this.across.crossVectors(this.normal, this.along).normalize();
      this.wide = 0.5 * index.distanceTo(last) + (0.011 * scale) / size;
      this.back = this.spot.dot(this.normal) * 2;
    }
    this.corners = [];
    if (this.normal) {
      const mid = this.middle.dot(this.across);
      for (const l of [0.05, 0.35, 0.7, 1, 1.3]) {
        for (const s of [-0.85, -0.4, 0, 0.4, 0.85]) {
          for (const h of [-0.4, 0.4]) this.corners.push(this.along.clone().multiplyScalar(l).addScaledVector(this.across, mid + s * this.wide - l * this.along.dot(this.across)).addScaledVector(this.normal, h * this.back));
        }
      }
    }
    this.inverse = new Matrix4();
    /** Radians each finger bone is bent by. */
    this.bent = this.fingers.map(() => 0);
    this.like = [0, 0, 0, 0];
    this.away = [...this.fingers, ...this.thumb].map(() => 0);
    this.length = 0;
    this.lift = 0;
    /** What every layer together does to this hand, as it is being shown, and how fast that is changing. */
    this.change = new Vector3();
    this.pace = new Vector3();
    this.bare = new Vector3();
    /** Where the self-contact left the palm. */
    this.safe = new Vector3();
    this.known = false;
  }

  /** From 0, a forearm out of its own body, to 1, 3 cm too deep. */
  sunk() {
    return clamp((this.body.self.inside(this.limb) / this.body.scale - 0.006) / 0.024, 0, 1);
  }

  /** From 0, a forearm less than 5 cm into its own body, to 1, twice that: no way to get there. */
  lost() {
    return clamp(this.body.self.inside(this.limb) / this.body.scale / 0.05 - 1, 0, 1);
  }

  /** Keeps where the animation has the hand, before anything corrects it. */
  mark() {
    this.bare.setFromMatrixPosition(this.hand.matrixWorld).sub(v.setFromMatrixPosition(this.upper.matrixWorld));
  }

  /**
   * The last word. Every layer is smooth on its own, but together they can still disagree from one frame to the next.
   * What they do to the hand may not speed up or stop faster than `most`, in metres per second squared. The animation itself is not touched.
   */
  settle(step, most, solid, held, firm = false) {
    this.read();
    this.safe.copy(this.point);
    raw.subVectors(this.wrist, this.shoulder).sub(this.bare);
    if (!this.known || step <= 0 || firm) {
      // Somebody stopped it, and it stops there and then.
      if (!this.known || firm) this.pace.set(0, 0, 0);
      this.known = true;
      this.change.copy(raw);
      return;
    }
    const limit = most * this.body.scale;
    w.subVectors(raw, this.change);
    const far = w.length();
    // The speed from which it can still stop in time.
    const speed = Math.min(far / step, Math.sqrt(2 * limit * far));
    if (far > 1e-9) w.multiplyScalar(speed / far);
    w.sub(this.pace);
    const jump = w.length();
    if (jump > limit * step) w.multiplyScalar((limit * step) / jump);
    this.pace.add(w);
    this.change.addScaledVector(this.pace, step);
    if (raw.distanceToSquared(this.change) < (5e-4 * this.body.scale) ** 2) return;
    solveTwoBone(this.upper, this.lower, this.hand, w.copy(this.shoulder).add(this.bare).add(this.change));
    this.read();
    const k = solid ? this.sunk() : 0;
    if (k > 0) {
      // Smooth is not worth an arm inside the chest.
      this.change.lerp(raw, k * (held ? GIVE_IN_HAND : 1));
      solveTwoBone(this.upper, this.lower, this.hand, w.copy(this.shoulder).add(this.bare).add(this.change));
      this.read();
    }
  }

  read() {
    this.shoulder.setFromMatrixPosition(this.upper.matrixWorld);
    this.wrist.setFromMatrixPosition(this.hand.matrixWorld);
    this.point.copy(this.spot).applyMatrix4(this.hand.matrixWorld);
    if (this.normal) this.out.copy(this.normal).transformDirection(this.hand.matrixWorld);
    v.setFromMatrixPosition(this.lower.matrixWorld);
    // The elbow never gets quite straight, and the palm is a little further than the wrist.
    this.length = 0.975 * (v.distanceTo(this.shoulder) + v.distanceTo(this.wrist)) + 0.7 * this.point.distanceTo(this.wrist);
    return this;
  }

  /**
   * Turns the hand so that the palm looks along `direction`. The forearm rolls first, as in a person, and the wrist bends what is left.
   * @param {number} most radians the wrist may bend
   */
  turn(direction, most, weight, follow) {
    if (!this.normal || weight <= 0) return;
    const line = raw.setFromMatrixPosition(this.lower.matrixWorld).sub(this.wrist).negate().normalize();
    const flat = v.copy(this.out).addScaledVector(line, -this.out.dot(line));
    const goal = w.copy(direction).addScaledVector(line, -direction.dot(line));
    // A palm that already looks along the forearm, or has to, says nothing about the roll.
    const sure = clamp((Math.min(flat.length(), goal.length()) - 0.15) / 0.35, 0, 1);
    const angle = Math.atan2(w1.crossVectors(flat, goal).dot(line), flat.dot(goal));
    this.roll += (clamp(angle, -ROLL, ROLL) * sure - this.roll) * follow;
    rolled.setFromAxisAngle(line, this.roll);
    q.setFromUnitVectors(v.copy(this.out).applyQuaternion(rolled), direction);
    const bend = 2 * Math.acos(clamp(Math.abs(q.w), 0, 1));
    if (bend > most) q.slerp(ONE, 1 - most / bend);
    // Followed gently: near the limit of the wrist, a small change of the palm would be a big change of the turn.
    this.turned.slerp(q, follow);
    this.hand.getWorldQuaternion(facing);
    // Half of the roll is in the forearm, so that the skin of the wrist does not wring.
    rotateWorld(this.lower, q.setFromAxisAngle(line, this.roll * 0.5 * weight));
    rolled.setFromAxisAngle(line, this.roll * weight);
    q.copy(ONE).slerp(this.turned, weight).multiply(rolled).multiply(facing);
    this.lower.getWorldQuaternion(facing).invert();
    this.hand.quaternion.copy(facing).multiply(q);
    this.hand.updateWorldMatrix(false, true);
    this.read();
  }

  /** Swings the elbow until the forearm is out of its own body. The hand does not move. */
  swing(step, weight, low) {
    const { self } = this.body;
    const busy = Math.abs(this.swung) > 0.01 || self.inside(this.limb) > 0.004 * this.body.scale;
    this.swung += ((busy ? self.swing(this.limb, this.swung, low) : 0) - this.swung) * (1 - Math.exp(-step * 10));
    if (Math.abs(this.swung) < 1e-3) return;
    this.hand.getWorldQuaternion(facing);
    raw.subVectors(this.wrist, this.shoulder).normalize();
    rotateWorld(this.upper, q.setFromAxisAngle(raw, this.swung * weight));
    this.lower.getWorldQuaternion(rolled).invert();
    this.hand.quaternion.copy(rolled).multiply(facing);
    this.hand.updateWorldMatrix(false, true);
    this.read();
  }

  /** Turns the hand back to where the hold had it: the layers after the hold move the arm, and the arm carries the hand. */
  regain(most, weight, follow) {
    if (!this.normal) return;
    this.hand.getWorldQuaternion(facing);
    const off = facing.angleTo(this.faced);
    q.copy(this.faced).multiply(facing.invert());
    if (off > most) q.slerp(ONE, 1 - most / off);
    this.regained.slerp(q, follow);
    rotateWorld(this.hand, q.copy(ONE).slerp(this.regained, weight));
    this.read();
  }

  /** Turns the hand on the plane of the palm, until it points along `direction`. The wrist gives up to `most` radians. */
  twist(direction, most, weight, follow) {
    raw.copy(this.along).transformDirection(this.hand.matrixWorld);
    raw.addScaledVector(this.out, -raw.dot(this.out)).normalize();
    w1.copy(direction).addScaledVector(this.out, -direction.dot(this.out)).normalize();
    const angle = Math.atan2(v.crossVectors(raw, w1).dot(this.out), raw.dot(w1));
    this.twisted += (clamp(angle, -most, most) - this.twisted) * follow;
    rotateWorld(this.hand, q.setFromAxisAngle(this.out, this.twisted * weight));
    this.read();
  }

  /** People bend a wrist little. Past `most` radians between the forearm and the hand, the hand gives in. */
  relax(most, weight) {
    raw.copy(this.along).transformDirection(this.hand.matrixWorld);
    v.setFromMatrixPosition(this.lower.matrixWorld).sub(this.wrist).negate().normalize();
    const over = raw.angleTo(v) - most;
    if (over <= 0) return;
    rotateWorld(this.hand, q.setFromAxisAngle(w.crossVectors(raw, v).normalize(), over * weight));
    this.read();
  }

  /**
   * Fingers around the edge of another hand, onto its back: each joint closes until its bone meets the hand, the first ones first.
   * @param {(finger: number) => number} pace 0 to 1, how closed each finger may be, from the index to the little one
   */
  wrap(pace, follow, blocked) {
    const axis = raw.copy(this.along).transformDirection(this.hand.matrixWorld).cross(this.out).normalize().clone();
    const from = new Vector3();
    const reach = new Vector3();
    let finger = -1;
    let joint = 0;
    this.fingers.forEach((bone, i) => {
      if (!this.fingers.includes(bone.parent)) {
        finger++;
        joint = 0;
      } else joint++;
      const next = bone.children.find((c) => c.isBone);
      // The last bone of many rigs is only an end.
      if (!next && joint > 2) return;
      from.setFromMatrixPosition(bone.matrixWorld);
      // Everything from here to the finger tip goes along.
      const rest = [];
      let before = from.clone();
      for (let b = next, n = 0; b && n < 3; b = b.children.find((c) => c.isBone), n++) {
        const p = new Vector3().setFromMatrixPosition(b.matrixWorld);
        rest.push(before.clone().add(p).multiplyScalar(0.5).sub(from), p.clone().sub(from));
        before = p;
      }
      if (!next) rest.push(reach.copy(bone.position).applyMatrix4(bone.matrixWorld).sub(from).clone());
      const most = [1.1, 1.5, 0.9][joint] ?? 0;
      // The first joint may also open, for a finger that lies along the other palm.
      const least = joint === 0 ? -0.12 : 0;
      let free = least;
      let was = false;
      for (let k = 0; k <= 16; k++) {
        const angle = least + ((most - least) * k) / 16;
        if (rest.some((p) => blocked(w1.copy(p).applyAxisAngle(axis, angle).add(from)))) {
          if (was) break;
          continue;
        }
        was = true;
        free = angle;
      }
      if (free > 0) free *= pace(finger);
      // The fingers of a hand that holds bend alike.
      const beside = this.bent[i - (joint + 1)] !== undefined && finger > 0 ? this.like[joint] : free;
      free = Math.min(free, beside + 0.3);
      this.like[joint] = free;
      this.bent[i] += (free - this.bent[i]) * follow;
      if (Math.abs(this.bent[i]) > 1e-3) rotateWorld(bone, q.setFromAxisAngle(axis, this.bent[i]));
    });
  }

  /** Whether the fingers can go between those of another hand. */
  get laces() {
    return !!this.normal && this.row.every((f) => f.at && f.bones.length === 3);
  }

  /** Half of the space between two knuckles, from the little finger to the index, in hand space. */
  half() {
    return this.row[0].at.clone().sub(this.row[3].at).divideScalar(6);
  }

  /**
   * Fingers between the fingers of `other`. The first bone goes down between two knuckles, the next two lie on the back of that hand.
   * @param {number} ahead 1 for the hand that is ahead, whose index is outside, 0 for the other one
   */
  thread(other, ahead, weight, follow) {
    const size = other.hand.getWorldScale(w).x;
    const k = other.body.scale;
    const { matrixWorld } = other.hand;
    const back = other.normal.clone().transformDirection(matrixWorld).negate();
    const down = other.along.clone().transformDirection(matrixWorld).negate();
    const half = other.half();
    const from = new Vector3();
    const aim = new Vector3();
    const now = new Vector3();
    this.row.forEach(({ bones }, i) => {
      // The place between two knuckles, or beside the last one.
      const beside = i - ahead;
      const gap = beside < 0 ? other.row[0].at.clone().addScaledVector(half, 1.15) : beside > 2 ? other.row[3].at.clone().addScaledVector(half, -1.15) : other.row[beside].at.clone().add(other.row[beside + 1].at).multiplyScalar(0.5);
      gap.applyMatrix4(matrixWorld);
      const high = other.back * 0.5 * size;
      const way = [
        gap.clone().addScaledVector(down, -0.012 * k).addScaledVector(back, high * 0.35),
        gap.clone().addScaledVector(down, 0.012 * k).addScaledVector(back, high + 0.009 * k),
        gap.clone().addScaledVector(down, 0.045 * k).addScaledVector(back, high + 0.004 * k),
      ];
      bones.forEach((bone, j) => {
        const next = bone.children.find((c) => c.isBone);
        from.setFromMatrixPosition(bone.matrixWorld);
        if (next) now.setFromMatrixPosition(next.matrixWorld);
        else now.copy(bone.position).applyMatrix4(bone.matrixWorld);
        now.sub(from).normalize();
        aim.copy(way[j]).sub(from).normalize();
        q.setFromUnitVectors(now, aim);
        const most = [1.4, 1.7, 1.2][j];
        const angle = 2 * Math.acos(clamp(Math.abs(q.w), 0, 1));
        if (angle > most) q.slerp(ONE, 1 - most / angle);
        // Kept in the space of the bone, so that it follows the hand without delay.
        const rest = bone.quaternion.clone();
        rotateWorld(bone, q);
        const wish = rest.clone().invert().multiply(bone.quaternion);
        this.threads[i][j].slerp(wish, follow);
        bone.quaternion.copy(rest).multiply(q.copy(ONE).slerp(this.threads[i][j], weight));
        bone.updateWorldMatrix(false, true);
      });
    });
  }

  /** The thumb lies on the back of the other hand, at `point`. */
  press(point, weight, follow) {
    const bones = this.thumb.slice(0, 3);
    const rest = bones.map((b) => b.quaternion.clone());
    const last = bones.at(-1);
    const end = new Vector3();
    const tip = () => {
      const next = last.children.find((c) => c.isBone);
      return next ? end.setFromMatrixPosition(next.matrixWorld) : end.copy(last.position).applyMatrix4(last.matrixWorld);
    };
    for (let round = 0; round < 4; round++) {
      for (let i = bones.length - 1; i >= 0; i--) {
        const at = w1.setFromMatrixPosition(bones[i].matrixWorld);
        q.setFromUnitVectors(v.copy(tip()).sub(at).normalize(), w.copy(point).sub(at).normalize());
        rotateWorld(bones[i], q);
        // As far as a thumb goes.
        const off = bones[i].quaternion.angleTo(rest[i]);
        const most = [0.6, 0.6, 0.7][i];
        if (off > most) bones[i].quaternion.copy(rest[i].clone().slerp(bones[i].quaternion, most / off));
        bones[i].updateWorldMatrix(false, true);
      }
    }
    bones.forEach((b, i) => {
      q.copy(rest[i]).invert().multiply(b.quaternion);
      this.pressed[i].slerp(q, follow);
      b.quaternion.copy(rest[i]).multiply(q.copy(ONE).slerp(this.pressed[i], weight));
    });
    this.hand.updateWorldMatrix(false, true);
  }

  /** Bends the arm until the palm is at `point`. */
  take(point, weight) {
    w.copy(point).add(this.wrist).sub(this.point);
    solveTwoBone(this.upper, this.lower, this.hand, w, weight);
    this.read();
  }

  /**
   * Closes the fingers, up to `angle` radians per joint, each one until it meets something.
   * `lying`: the open hand already lies on the surface, so a finger that starts in contact looks for the first place where it is free
   */
  close(angle, follow, blocked, lying = false) {
    if (!this.normal || angle <= 0) return;
    const axis = raw.copy(this.along).transformDirection(this.hand.matrixWorld).cross(this.out).normalize();
    this.fingers.forEach((bone, i) => {
      const next = bone.children.find((c) => c.isBone);
      const from = new Vector3().setFromMatrixPosition(bone.matrixWorld);
      const reach = next ? new Vector3().setFromMatrixPosition(next.matrixWorld) : new Vector3().copy(bone.position).applyMatrix4(bone.matrixWorld);
      reach.sub(from);
      let free = 0;
      let was = false;
      for (let k = 1; k <= 6; k++) {
        const to = reach.clone().applyAxisAngle(axis, (angle * k) / 6);
        if (blocked(w1.copy(from).addScaledVector(to, 0.5)) || blocked(w1.copy(from).add(to))) {
          if (!lying || was) break;
          continue;
        }
        was = true;
        free = (angle * k) / 6;
      }
      // It opens at once and closes gently.
      this.bent[i] = Math.min(free, this.bent[i] + (free - this.bent[i]) * follow);
      if (this.bent[i] > 0) rotateWorld(bone, q.setFromAxisAngle(axis, this.bent[i]));
    });
  }

  /** Opens the fingers that would go into the other hand, backwards or, for the thumb, to the outside of the palm. */
  open(follow, blocked, weight, behind) {
    if (!this.normal) return;
    [...this.fingers, ...this.thumb].forEach((bone, i) => {
      const next = bone.children.find((c) => c.isBone);
      const from = new Vector3().setFromMatrixPosition(bone.matrixWorld);
      const reach = next ? new Vector3().setFromMatrixPosition(next.matrixWorld) : new Vector3().copy(bone.position).applyMatrix4(bone.matrixWorld);
      reach.sub(from);
      const axis = new Vector3().crossVectors(this.out, reach);
      if (axis.lengthSq() < 1e-6 * reach.lengthSq()) return;
      axis.normalize();
      // Backwards when the other hand is on the side of the palm, closing when it is behind.
      const small = (behind ? -1 : 1) * (i < this.fingers.length ? 0.08 : 0.12);
      let need = 0;
      for (let k = 0; k <= 9; k++) {
        need = k * small;
        const to = reach.clone().applyAxisAngle(axis, need);
        if (!blocked(w1.copy(from).addScaledVector(to, 0.5)) && !blocked(w1.copy(from).add(to))) break;
      }
      this.away[i] += (need - this.away[i]) * follow;
      if (Math.abs(this.away[i]) > 1e-3) rotateWorld(bone, q.setFromAxisAngle(axis, this.away[i] * weight));
    });
  }

  /** Height of the lowest point of the hand: wrist, palm, knuckles and finger tips. */
  lowest() {
    const thin = 0.008 * this.body.scale;
    let y = Math.min(this.wrist.y - 0.02 * this.body.scale, this.point.y);
    for (const bone of this.fingers) {
      const next = bone.children.find((c) => c.isBone);
      y = Math.min(y, v.setFromMatrixPosition(bone.matrixWorld).y - thin);
      if (!next) y = Math.min(y, v.copy(bone.position).applyMatrix4(bone.matrixWorld).y - thin);
    }
    return y;
  }

  /** Lifts a hand that is under the ground: at once on the way up, gently on the way back. */
  above(floor, step) {
    this.read();
    const height = floor.at(this.wrist);
    this.lift *= Math.exp(-step * 14);
    if (this.wrist.y - height > 0.25 * this.body.scale && this.lift < 1e-4) {
      this.lift = 0;
      return;
    }
    this.lift = Math.max(this.lift, height - this.lowest());
    if (this.lift > 1e-4) this.take(face.copy(this.point).setY(this.point.y + this.lift), 1);
  }

  /** The side of the hand that touches: the palm when it looks along `direction`, the back when it looks away, and something between them on its edge. */
  side(direction) {
    if (!this.normal) return;
    const f = clamp(this.out.dot(direction) * 1.25, -1, 1);
    this.spot.copy(this.middle).addScaledVector(this.normal, this.middle.dot(this.normal) * (f - 1));
    this.read();
  }

  /** Whether a world point is inside this palm, without the fingers. */
  flat(point, thin) {
    if (!this.normal) return false;
    v.copy(point).applyMatrix4(this.inverse.copy(this.hand.matrixWorld).invert());
    const h = v.dot(this.normal);
    const l = v.dot(this.along) / this.along.lengthSq();
    return Math.abs(h) < this.back * 0.5 + thin / this.hand.getWorldScale(w).x && l > -0.1 && l < 1.1 && Math.abs(v.dot(this.across) - this.middle.dot(this.across)) < this.wide;
  }

  /** Points of the palm, on the skin of both sides, from the place that touches, in the world. */
  shape() {
    const m = new Matrix4().extractRotation(this.hand.matrixWorld);
    const size = this.hand.getWorldScale(w).x;
    return this.corners.map((p) => p.clone().sub(this.spot).multiplyScalar(size).applyMatrix4(m));
  }

  /** Whether a world point is inside this palm or one of its fingers. */
  covers(point, much = 1) {
    const thin = 0.008 * much * this.body.scale;
    if (this.flat(point, thin)) return true;
    for (const bone of this.fingers) {
      const next = bone.children.find((c) => c.isBone);
      if (!next) continue;
      v.setFromMatrixPosition(bone.matrixWorld);
      w.setFromMatrixPosition(next.matrixWorld).sub(v);
      const t = clamp(face.subVectors(point, v).dot(w) / (w.lengthSq() || 1), 0, 1);
      if (face.addScaledVector(w, -t).lengthSq() < (2 * thin) ** 2) return true;
    }
    return false;
  }
}

/** Place of the base of a finger in the space of the hand. */
function knuckle(bone, hand) {
  const p = bone.position.clone();
  for (let o = bone.parent; o !== hand; o = o.parent) p.multiply(o.scale).applyQuaternion(o.quaternion).add(o.position);
  return p;
}

/** How far the skin of the palm is from the bone, or `usual` when there is no skin to measure. */
function thickness(skin, spot, normal, usual, near, share = 0.8) {
  const heights = [];
  for (let i = 0; i < skin.length; i += 3) {
    v.fromArray(skin, i).sub(spot);
    const h = v.dot(normal);
    if (h > 0 && v.lengthSq() - h * h < near * near) heights.push(h);
  }
  if (heights.length < 6) return usual;
  return clamp(heights.sort((a, b) => a - b)[Math.floor(heights.length * share)], usual * 0.5, usual * 2.2);
}

/** A palm on another palm, or on an object. Get it from {@link Ginga#hold} or {@link Ginga#touch}. */
export class Hold {
  /** @internal */
  constructor(palms, object, options) {
    this.options = { at: null, near: null, grip: 0, wrist: 1.2, fadeIn: 0.2, fadeOut: 0.25, radius: 0, side: null, padding: 0, clothes: null, along: null, clasp: false, lace: false, pumps: 0, low: 0, bend: 0.8, ...options };
    /** @internal What a single palm rests on. */
    this.surface = null;
    /** @internal Whether it is a part of the same body, which is solved after the self-contact. */
    this.own = false;
    /** @internal */
    this.onArm = 0;
    /** @internal */
    this.palms = palms;
    /** @internal A handshake: the hands lock between thumb and index, on the diagonal, and the fingers go around. */
    this.clasp = false;
    if (this.options.clasp && palms.length === 2) {
      if (palms[0].limb !== palms[1].limb) throw new Error('three-ginga: a clasp takes two right hands or two left hands');
      this.clasp = palms.every((p) => p.web);
      if (this.clasp) for (const p of palms) p.spot.copy(p.web);
    }
    /** @internal Fingers between fingers. */
    this.laced = false;
    if (this.options.lace && palms.length === 2) {
      if (palms[0].limb === palms[1].limb) throw new Error('three-ginga: to lace the fingers, one hand is a left one and the other a right one');
      this.laced = palms.every((p) => p.laces);
      if (this.laced) {
        palms.forEach((p, i) => {
          p.middle.addScaledVector(p.along, 0.2).addScaledVector(p.half(), i ? 0.5 : -0.5);
          p.spot.copy(p.middle);
        });
      }
    }
    /** @internal Seconds since they are holding. */
    this.held = 0;
    /** @internal Metres between the two palms so that their edges do not go in. */
    this.air = 0;
    this.line = new Vector3();
    this.rise = new Vector3();
    if (palms.length === 1) this.rest(object);
    /** 0 to 1: how much of the hold is being shown. */
    this.weight = 0;
    /** Metres between the two palms, or between the palm and the object, on this frame. */
    this.distance = Infinity;
    /** Whether the arms are long enough for it from where they are. */
    this.reachable = false;
    this.released = false;
    this.phase = 0;
    this.wanted = false;
    /** @internal Which of the two hands leads when they have to meet again: 0 the first, 1 the second. */
    this.share = 0.5;
    /** @internal How much an arm that would go into a body pulls the meeting point to its side. */
    this.pull = 0;
    this.led = null;
    this.axis = new Vector3();
    this.normal = new Vector3(0, 1, 0);
    /** @internal Where the palm of a touch goes, on this frame. */
    this.landing = new Vector3();
    /** @internal Where the palm was before the hold. */
    this.clean = new Vector3();
    /** @internal From one palm to the other, on the last frame without the hold. */
    this.last = null;
    /** @internal Whether they met between two frames, and were already leaving on the second one. */
    this.late = false;
  }

  /** @internal */
  rest(object) {
    const o = this.options;
    const { body } = this.palms[0];
    if (object?.ground) {
      this.surface = new Floor(object.ground);
      o.near ??= 0.15 * body.scale;
    } else if (typeof object === 'string') {
      this.surface = new Part(body, object, o);
      this.own = true;
      this.onArm = +/Arm/.test(object);
    } else if (object?.part) {
      this.surface = new Part(object.body, object.part, o);
      this.own = object.body === body;
    } else if (object?.isVector3 || object?.isObject3D) this.surface = new Round(object, o);
    else throw new Error("three-ginga: touch() takes an Object3D, a Vector3, 'ground', a part of the body such as 'head', or { body, part }");
  }

  /** Whether they are touching on this frame: less than 1.5 cm apart, for an adult. */
  get touching() {
    return this.distance < 0.015 * this.palms[0].body.scale;
  }

  /** Lets go, over `fadeOut`. After it, the hold is over. */
  release() {
    this.released = true;
  }

  /** @internal */
  has(body) {
    return this.palms.some((p) => p.body === body) || this.surface?.body === body;
  }

  /** @internal Whether these two arms are holding each other, so that the contact between them is left to the hold. */
  get active() {
    // Until it has the hands, the contact still keeps one from going through the other.
    return this.phase > 0.4 && this.palms.length === 2;
  }

  /** @internal Runs after the contact. `busy` has the hands that another hold already took. Returns false when it is over. */
  solve(step, busy, solid = true) {
    this.solid = solid;
    const o = this.options;
    const { palms } = this;
    if (palms.some((p) => p.body.gone)) {
      this.wanted = false;
      this.phase = this.weight = this.air = this.pull = 0;
      this.distance = Infinity;
      this.last = null;
      for (const p of palms) p.known = false;
      return !this.released;
    }
    for (const p of palms) p.read();
    this.clean.copy(palms[0].point);
    if (this.surface) this.surface.fresh = true;
    const slack = 0.05 * palms[0].body.scale;
    const missing = this.place(o);
    // Once held, it takes a little more to lose it than it took to get it.
    this.reachable = missing <= (this.phase > 0 ? slack : 0.1 * slack);
    const gap = this.passing();
    // A clap that was over before this frame is still shown: the hands stay for as long as they take to arrive.
    this.late = this.wanted ? this.late && this.phase < 1 : gap < o.near && this.gap() >= o.near;
    const near = o.near === null || this.late || gap < o.near * (this.wanted ? 1.6 : 1);
    // Letting go is not undone halfway: the hands would be yanked back.
    const leaving = !this.wanted && this.phase > 0;
    this.wanted = !this.released && !leaving && this.reachable && near && palms.every((p) => p.body.enabled && !busy.has(p.hand));
    const pace = this.wanted ? o.fadeIn : o.fadeOut;
    this.phase = clamp(this.phase + (this.wanted ? 1 : -1) * (pace > 0 ? step / pace : 1), 0, 1);
    this.weight = smooth(this.phase);
    if (this.wanted) this.held = this.phase === 1 ? this.held + step : 0;
    if (this.phase > 0) {
      for (const p of palms) busy.add(p.hand);
      // Letting go: what is left is the correction of the last instant, fading. Chasing a hand that is already leaving would yank the arm.
      const go = (part, apart) => {
        for (const p of palms) {
          if (this.wanted) p[part].subVectors(meet, p.point).addScaledVector(this.axis, (p === palms[0] ? -0.5 : 0.5) * apart);
          p.take(face.copy(p.point).add(p[part]), this.weight);
        }
      };
      // The arms go first: they carry the hands with them, and a palm that was already turned would look elsewhere on arrival.
      go('shift', 0);
      this.aim(step);
      const follow = 1 - Math.exp(-step * 18);
      palms.forEach((p, i) => p.turn(face.copy(this.axis).multiplyScalar(i ? -1 : 1), o.wrist, this.weight, follow));
      // Both hands point a little down, so that they cross and the fingers get to the other side.
      if (this.clasp) palms.forEach((p, i) => p.twist(face.copy(this.line).multiplyScalar(i ? -Math.cos(TILT) : Math.cos(TILT)).addScaledVector(this.rise, -Math.sin(TILT)), 0.9, this.weight, follow));
      if (this.laced) {
        // Both hands point the same way, so that the knuckles are side by side.
        const both = new Vector3();
        for (const p of palms) both.add(raw.copy(p.along).transformDirection(p.hand.matrixWorld));
        if (both.lengthSq() > 0.05) for (const p of palms) p.twist(both, 0.9, this.weight, follow);
      }
      if (!(this.surface instanceof Floor)) for (const p of palms) p.relax(o.bend, this.weight);
      // The palms moved when the wrists turned.
      if (palms[1] && !this.clasp) palms.forEach((p, i) => p.side(face.copy(this.axis).multiplyScalar(i ? -1 : 1)));
      this.place(o);
      this.spread(step);
      go('trim', this.clearance());
      if (this.own && this.solid) {
        const [p] = palms;
        p.swing(step, this.weight, this.options.low);
        // No way for the forearm to get there: the hand stays short of it, towards where the self-contact had left it.
        this.pull += (p.lost() - this.pull) * (1 - Math.exp(-step * GIVE_IN));
        if (this.pull > 0.01) p.take(face.copy(p.point).lerp(this.clean, this.pull), 1);
      }
      if (palms.length === 1) this.dress(step);
      for (const p of palms) {
        p.goal.copy(p.point);
        p.hand.getWorldQuaternion(p.faced);
      }
    } else {
      this.axis.set(0, 0, 0);
      for (const p of palms) {
        p.turned.identity();
        p.regained.identity();
        p.roll = 0;
        p.twisted = 0;
        p.swung = 0;
      }
    }
    return !(this.released && this.phase === 0);
  }

  /** The fingers. Last of all in a pair: the hands still move a little against each other after the arms are solved. */
  dress(step) {
    const { palms, options: o } = this;
    if (this.clasp) return this.lock(step);
    const follow = 1 - Math.exp(-step * 20);
    if (this.laced) {
      const g = smooth(clamp((this.phase - 0.35) / 0.65, 0, 1));
      palms.forEach((p, i) => p.thread(palms[1 - i], i ? 0 : 1, g, follow));
      // The thumbs rest on each other: the first one on the back of the other hand, the second one beside it.
      const late = smooth(clamp((this.phase - 0.6) / 0.4, 0, 1));
      palms.forEach((p, i) => {
        const other = palms[1 - i];
        if (!p.web || !other.web) return;
        const k = p.body.scale;
        const size = other.hand.getWorldScale(w).x;
        const at = other.web.clone().addScaledVector(other.half(), i ? 1.2 : 0.4).applyMatrix4(other.hand.matrixWorld);
        const out = other.normal.clone().transformDirection(other.hand.matrixWorld);
        const ahead = other.along.clone().transformDirection(other.hand.matrixWorld);
        p.press(at.addScaledVector(out, -(i ? 0.35 : 1) * other.back * size - (i ? 0 : 0.012) * k).addScaledVector(ahead, (i ? 0.03 : 0.012) * k), late, follow);
      });
      return undefined;
    }
    palms.forEach((p, i) => p.close(o.grip * 0.9 * this.weight, follow, (point) => this.blocked(palms[1 - i], point), !!this.surface && !(this.surface instanceof Round)));
    if (palms[1]) palms.forEach((p, i) => p.open(follow, (point) => palms[1 - i].covers(point), this.weight, p.out.dot(this.axis) * (i ? -1 : 1) < -0.3));
    return undefined;
  }

  /** Closes a handshake: once the hands have locked, one finger after the other, and the thumb at the end. */
  lock(step) {
    const { palms } = this;
    const grip = clamp(this.options.grip, 0, 1);
    const follow = 1 - Math.exp(-step * 16);
    const part = (from) => smooth(clamp((this.phase - from) / (1 - from), 0, 1));
    palms.forEach((p, i) => p.wrap((finger) => grip * part(0.45 + 0.1 * finger), follow, (point) => palms[1 - i].covers(point, 0.8)));
    palms.forEach((p, i) => {
      const other = palms[1 - i];
      const k = p.body.scale;
      // Over the skin between thumb and index of the other one, onto the back of the hand.
      const back = other.back * other.hand.getWorldScale(w).x;
      const at = new Vector3().copy(other.web).applyMatrix4(other.hand.matrixWorld);
      at.addScaledVector(this.axis, (i ? -1 : 1) * (back + PAD * k)).addScaledVector(this.line, (i ? -1 : 1) * 0.03 * k).addScaledVector(this.rise, -0.012 * k);
      p.press(at, grip * part(0.7), follow);
    });
  }

  /** Metres of air between two palms that cannot look straight at each other: their edges would go in. */
  clearance() {
    return this.air;
  }

  /** Finds how far apart the two palms have to be, along the line between them, for neither to be inside the other. */
  spread(step) {
    const [a, b] = this.palms;
    if (!b?.normal || !a.normal || this.clasp || this.laced) return;
    const k = a.body.scale;
    const most = 0.05 * k;
    let need = 0;
    for (const [x, y, way] of [[a, b, -1], [b, a, 1]]) {
      for (const p of x.shape()) {
        while (need < most && y.flat(raw.copy(y.point).add(p).addScaledVector(this.axis, way * need), -0.002 * k)) need += 0.0025 * k;
      }
    }
    this.air += (need - this.air) * (1 - Math.exp(-step * 14));
  }

  /** Whether a finger would be inside the other hand, or the object, at this point. */
  blocked(other, point) {
    if (other) return other.covers(point);
    return this.surface.inside(point, 0.006 * this.palms[0].body.scale);
  }

  /** @internal After every other layer, because the self-contact may still move an arm. */
  measure(step, solid) {
    const [a, b] = this.palms;
    if (this.palms.some((p) => p.body.gone)) return;
    for (const p of this.palms) p.read();
    if (b && this.phase > 0 && !this.wanted) {
      // Letting go: no more looking for the other palm.
      for (const p of this.palms) {
        // The hand turns around its wrist: the place of the palm is taken before that.
        p.safe.copy(p.point).addScaledVector(p.last, this.weight);
        p.regain(0, this.weight, 1 - Math.exp(-step * 15));
        p.take(face.copy(p.safe), 1);
      }
    } else if (b && this.phase > 0) {
      for (const p of this.palms) p.last.copy(p.point);
      // One of the arms may have been taken out of its own body, and each of them eased on its own: they meet again,
      // closer to the one that had to move more.
      const [x, y] = this.palms.map((p) => p.point.distanceTo(p.goal) + 0.01 * p.body.scale);
      this.share += (y / (x + y) - this.share) * (1 - Math.exp(-step * 10));
      meet.lerpVectors(a.point, b.point, this.share);
      const part = () => {
        const apart = this.clearance();
        this.palms.forEach((p, i) => p.take(face.copy(meet).addScaledVector(this.axis, (i ? 0.5 : -0.5) * apart), this.weight));
      };
      part();
      for (const p of this.palms) {
        p.safe.copy(p.point);
        p.regain(this.options.wrist * 0.7, this.weight, 1 - Math.exp(-step * 15));
        p.take(face.copy(p.safe), 1);
      }
      if (solid) {
        // The way to the other hand goes through one of the bodies: both go towards where that arm is free, a little more on every frame.
        const [i, j] = this.palms.map((p) => p.sunk());
        this.pull += (Math.max(i, j) - this.pull) * (1 - Math.exp(-step * GIVE_IN));
        if (this.pull > 0.01) {
          const p = i > j || (i === j && this.led === a) ? a : b;
          this.led = p;
          const hand = p.body.hands[p.limb];
          if (hand.known) {
            meet.lerp(hand.safe, this.pull);
            part();
          }
        }
      }
      for (const p of this.palms) p.last.subVectors(p.point, p.last).divideScalar(this.weight || 1);
    }
    if (b && this.phase > 0) this.dress(step);
    // On the ground, what counts is the part of the hand that touches it first.
    this.distance = this.surface instanceof Floor ? Math.max(0, a.lowest() - this.surface.at(a.point)) : Math.max(0, this.gap() - this.air);
  }

  /** Decides where they meet and leaves it in `meet`. Returns how many metres the arms are short of. */
  place(o) {
    const [a, b] = this.palms;
    if (!b) {
      if (!this.surface.find(a, meet, this.normal)) return Infinity;
      this.landing.copy(meet);
      return meet.distanceTo(a.shoulder) - a.length;
    }
    const at = typeof o.at === 'function' ? o.at() : o.at;
    if (at) meet.copy(at);
    else meet.lerpVectors(a.point, b.point, 0.5);
    if (o.pumps > 0 && this.held > 0) {
      // Up and down, from the elbow, fading.
      const t = (this.held - 0.1) * PUMP;
      if (t > 0 && t < o.pumps) meet.y += Math.sin(t * 2 * Math.PI) * 0.028 * a.body.scale * smooth(Math.min(1, t * 3)) * smooth(Math.min(1, (o.pumps - t) * 1.2));
    }
    // Into the reach of both arms: a few rounds go to the closest place that serves the two.
    for (let i = 0; i < 8; i++) {
      for (const p of this.palms) {
        v.subVectors(meet, p.shoulder);
        if (v.length() > p.length) meet.copy(p.shoulder).add(v.setLength(p.length));
      }
    }
    return Math.max(...this.palms.map((p) => meet.distanceTo(p.shoulder) - p.length));
  }

  gap() {
    const [a, b] = this.palms;
    return a.point.distanceTo(b ? b.point : this.landing);
  }

  /** The same, at the moment since the last frame when two palms that are not holding were the closest: a quick clap may fit between two frames. */
  passing() {
    const [a, b] = this.palms;
    if (!b || this.wanted) {
      this.last = null;
      return this.gap();
    }
    raw.subVectors(a.point, b.point);
    this.last ??= raw.clone();
    w.subVectors(raw, this.last);
    const t = clamp(-this.last.dot(w) / (w.lengthSq() || 1), 0, 1);
    const closest = w.multiplyScalar(t).add(this.last).length();
    this.last.copy(raw);
    return closest;
  }

  /** The line the palms face each other along, from the first to the second. It turns gently, so that a wrist never flips. */
  aim(step) {
    const [a, b] = this.palms;
    if (!b) raw.copy(this.normal).negate();
    else if (this.clasp) {
      // Thumbs up, and the palms on the plane of the two arms.
      raw.subVectors(b.shoulder, a.shoulder);
      raw.y *= 0.6;
      raw.normalize();
      if (this.line.lengthSq() < 0.5) this.line.copy(raw);
      this.line.lerp(raw, 1 - Math.exp(-step * 12)).normalize();
      this.rise.copy(UP).addScaledVector(this.line, -this.line.y);
      if (this.rise.lengthSq() < 0.05) this.rise.copy(a.out).cross(this.line);
      this.rise.normalize();
      raw.crossVectors(this.rise, this.line).multiplyScalar(a.limb ? 1 : -1);
    } else {
      raw.set(0, 0, 0);
      if (a.normal) raw.add(a.out);
      if (b.normal) raw.sub(b.out);
      raw.multiplyScalar(a.normal && b.normal ? 0.5 : 1);
      // No palm can look along the forearm, so that part of the wish is of no use.
      face.subVectors(a.wrist, v.setFromMatrixPosition(a.lower.matrixWorld)).normalize();
      w.subVectors(b.wrist, v.setFromMatrixPosition(b.lower.matrixWorld)).normalize();
      if (face.dot(w) < 0) w.negate();
      face.add(w).normalize();
      raw.addScaledVector(face, -raw.dot(face));
      // The more the two palms look the same way, the less they say. Then both turn halfway, across the line between the characters.
      const doubt = 1 - Math.min(1, raw.length() / 0.7);
      if (doubt > 0) {
        w.subVectors(b.shoulder, a.shoulder).cross(UP);
        w.addScaledVector(face, -w.dot(face));
        if (w.lengthSq() < 1e-9) w.set(1, 0, 0);
        w.normalize();
        if ((this.axis.lengthSq() > 0.5 ? this.axis : raw).dot(w) < 0) w.negate();
        raw.addScaledVector(w, doubt);
      }
      raw.normalize();
    }
    if (this.axis.lengthSq() < 0.5) this.axis.copy(raw);
    else this.axis.lerp(raw, 1 - Math.exp(-step * 12));
    if (this.axis.lengthSq() < 1e-6) this.axis.copy(raw);
    this.axis.normalize();
  }
}

/** @internal */
export const makePalm = (body, tip) => new Palm(body, tip);
