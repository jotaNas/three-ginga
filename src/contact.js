import { Vector3 } from 'three';
import { turned } from './self.js';

/** Capsules of a 1.75 m adult: from, to, radius, how easily the part gives way, and the limb it belongs to. The radius is for a model without skin to measure. */
const CAPSULES = [
  ['hips', 'chest', 0.125, 0.12, null, 'core'],
  ['chest', 'neck', 0.12, 0.12, null, 'core'],
  ['head', 'crown', 0.1, 0.25, null, 'core'],
];
for (const [side, arm, leg] of [['left', 0, 2], ['right', 1, 3]]) {
  CAPSULES.push(
    [`${side}UpperArm`, `${side}LowerArm`, 0.045, 0.45, arm, 'upper'],
    [`${side}LowerArm`, `${side}Hand`, 0.037, 0.85, arm, 'lower'],
    [`${side}Hand`, `${side}Finger`, 0.03, 1, arm, 'end'],
    [`${side}UpperLeg`, `${side}LowerLeg`, 0.076, 0.35, leg, 'upper'],
    [`${side}LowerLeg`, `${side}Foot`, 0.05, 0.7, leg, 'lower'],
    [`${side}Foot`, `${side}Foot`, 0.055, 0.75, leg, 'end'],
  );
}

const d1 = new Vector3();
const d2 = new Vector3();
const r = new Vector3();
const between = new Vector3();
const found = { s: 0, t: 0, distance: 0 };
const normal = between;
const near = found;
/** The same, for what is measured in between. */
const inner = new Vector3();
const innerNear = { s: 0, t: 0, distance: 0 };
const UP = new Vector3(0, 1, 0);
/** Which side of the other one a part came from, when it went through between two frames, and where it was coming from. */
const way = new Vector3();
const approach = new Vector3();
const now = new Vector3();
const p1 = new Vector3();
const p2 = new Vector3();
const q1 = new Vector3();
const q2 = new Vector3();
/** Metres per second, for an adult, below which nobody is going anywhere. */
const STILL = 0.1;
/** Below this squared length a segment is a point. Small enough for models built in centimetres and shown at 0.01. */
const EPS = 1e-14;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Closest points of two segments. Leaves the vector from the second to the first in `normal`. */
export function closestSegments(p1, q1, p2, q2, normal = between, near = found) {
  d1.subVectors(q1, p1);
  d2.subVectors(q2, p2);
  r.subVectors(p1, p2);
  const a = d1.lengthSq();
  const e = d2.lengthSq();
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  if (a <= EPS && e > EPS) t = clamp01(f / e);
  else if (a > EPS) {
    const c = d1.dot(r);
    if (e <= EPS) s = clamp01(-c / a);
    else {
      const b = d1.dot(d2);
      const den = a * e - b * b;
      s = den > 1e-9 * a * e ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    }
  }
  normal.copy(r).addScaledVector(d1, s).addScaledVector(d2, -t);
  near.s = s;
  near.t = t;
  near.distance = normal.length();
  return near;
}

const ROWS = 5;
const SECTORS = 16;
const TAU = Math.PI * 2;

/**
 * How thick a part is at each height and in each direction, measured on the skin. A body is wide from the side and shallow from the front:
 * with one radius for the whole trunk, two characters would be inside each other in one direction and have air between them in the other.
 */
class Shape {
  /**
   * @param {ContactState} state @param {object} c the capsule @param {(point: Vector3) => boolean} inside whether a point of the world is under the skin
   * @param {number} usual the radius of the same part in an adult of this size
   */
  constructor(state, c, inside, usual) {
    this.from = state.bones[c.from];
    /** The trunk twists: at each end, the side is the one of that bone. */
    this.to = c.to === 'chest' ? state.bones.chest : this.from;
    const axis = new Vector3().subVectors(c.b, c.a).normalize();
    const side = new Vector3(1, 0, 0);
    if (Math.abs(axis.x) > 0.8) side.set(0, 0, 1);
    side.addScaledVector(axis, -side.dot(axis)).normalize();
    const front = new Vector3().crossVectors(axis, side);
    this.sideFrom = side.clone().transformDirection(this.from.matrixWorld.clone().invert());
    this.sideTo = side.clone().transformDirection(this.to.matrixWorld.clone().invert());
    this.a = new Vector3();
    this.b = new Vector3();
    this.axis = new Vector3();
    this.radius = new Float32Array(ROWS * SECTORS);
    const at = new Vector3();
    const out = new Vector3();
    const step = 0.08 * usual;
    const line = new Float32Array(SECTORS);
    for (let row = 0; row < ROWS; row++) {
      for (let k = 0; k < SECTORS; k++) {
        const angle = (k / SECTORS) * TAU;
        out.copy(side).multiplyScalar(Math.cos(angle)).addScaledVector(front, Math.sin(angle));
        let far = 0;
        for (let r = 0; r < 2.6 * usual; r += step) if (inside(at.lerpVectors(c.a, c.b, (row + 0.5) / ROWS).addScaledVector(out, r))) far = r;
        line[k] = far;
      }
      // What touches in one direction is the furthest skin that way, which may be a little to the side.
      for (let k = 0; k < SECTORS; k++) {
        let most = 0;
        for (let j = -4; j <= 4; j++) most = Math.max(most, line[(k + j + SECTORS) % SECTORS] * Math.cos((j / SECTORS) * TAU));
        this.radius[row * SECTORS + k] = Math.min(2.2 * usual, Math.max(0.6 * usual, most));
      }
    }
    this.widest = Math.max(...this.radius);
    this.mean = this.radius.reduce((x, y) => x + y, 0) / this.radius.length;
  }

  resize(r) {
    for (let i = 0; i < this.radius.length; i++) this.radius[i] *= r;
    this.widest *= r;
    this.mean *= r;
  }

  read(c) {
    this.a.copy(this.sideFrom).transformDirection(this.from.matrixWorld);
    this.b.copy(this.sideTo).transformDirection(this.to.matrixWorld);
    this.axis.subVectors(c.b, c.a).normalize();
  }

  /** Thickness at `along`, from 0 to 1, towards `d`, which does not need to be a unit. */
  at(along, d, sign) {
    side.lerpVectors(this.a, this.b, along);
    const up = d.dot(this.axis);
    const x = (d.dot(side) - up * side.dot(this.axis)) * sign;
    const y = d.dot(front.crossVectors(this.axis, side)) * sign;
    const row = Math.min(ROWS - 1, Math.max(0, along * ROWS - 0.5));
    const y0 = Math.min(ROWS - 2, Math.floor(row));
    const turn = (Math.atan2(y, x) / TAU + 1) * SECTORS;
    const x0 = Math.floor(turn);
    const [fy, fx] = [row - y0, turn - x0];
    const g = (r, k) => this.radius[r * SECTORS + (k % SECTORS)];
    return (g(y0, x0) * (1 - fx) + g(y0, x0 + 1) * fx) * (1 - fy) + (g(y0 + 1, x0) * (1 - fx) + g(y0 + 1, x0 + 1) * fx) * fy;
  }
}
const side = new Vector3();
const front = new Vector3();

/** Metres between the axes of two capsules at which their skins touch, along `normal`, from `q` to `p`. */
const thickness = (p, q, s, t, along) => (p.shape ? p.shape.at(s, along, -1) : p.radius) + (q.shape ? q.shape.at(t, along, 1) : q.radius);

const deep = { s: 0, t: 0, distance: 0, depth: 0 };
const best = new Vector3();
/** Where along a part a point is, from 0 to 1. */
function closestTo(point, c) {
  d1.subVectors(c.b, c.a);
  const size = d1.lengthSq();
  return size > EPS ? clamp01(d2.subVectors(point, c.a).dot(d1) / size) : 0;
}
/** Keeps a place of each part in `deep`, and the way from one to the other in `best`, when they are deeper there than anywhere before. */
function look(p, q, s, t, air) {
  normal.lerpVectors(p.a, p.b, s).sub(now.lerpVectors(q.a, q.b, t));
  const distance = normal.length();
  const depth = thickness(p, q, s, t, normal) + air - distance;
  if (depth <= deep.depth) return;
  deep.s = s;
  deep.t = t;
  deep.distance = distance;
  deep.depth = depth;
  best.copy(normal);
}
/**
 * Where two parts are deepest in each other, by their outlines. The closest points of the two axes do not tell: people side by side are parallel,
 * and those points go from the hips to the shoulders when somebody breathes. Leaves the way from `q` to `p` in `normal`, not as a unit.
 */
function deepest(p, q, air) {
  deep.depth = -Infinity;
  const { s, t } = closestSegments(p.a, p.b, q.a, q.b);
  look(p, q, s, t, air);
  for (let row = 0; row < ROWS; row++) {
    const k = (row + 0.5) / ROWS;
    if (p.shape) look(p, q, k, closestTo(now.lerpVectors(p.a, p.b, k), q), air);
    if (q.shape) look(p, q, closestTo(now.lerpVectors(q.a, q.b, k), p), k, air);
  }
  normal.copy(best);
  return deep;
}

/** Whether two parts are too far to be closer than `reach` at any point. Rules out most pairs in a few sums. */
const beyond = (p, q, reach) => {
  const far = p.half + q.half + reach;
  return (p.middle.x - q.middle.x) ** 2 + (p.middle.y - q.middle.y) ** 2 + (p.middle.z - q.middle.z) ** 2 > far * far;
};

/** What the solver knows about one character. Created by {@link Body}. */
export class ContactState {
  /** @param {import('./self.js').SelfContact} [skin] with the outline of the body, when there is a skin to measure */
  constructor(bones, scale, yields = 1, skin = null) {
    this.bones = bones;
    this.scale = scale;
    this.capsules = CAPSULES.map(([from, to, radius, give, limb, part]) => ({ from, to, radius: radius * scale, shape: null, give: give * Math.max(yields, 1e-3), limb, part, a: new Vector3(), b: new Vector3(), middle: new Vector3(), half: 0, a0: new Vector3(), b0: new Vector3(), moved: 0, bare: [new Vector3(), new Vector3()], lean: limb !== null && limb < 2 ? [new Vector3(), new Vector3()] : null }));
    // `a` and `b` are the ends of a part, `a0` and `b0` where they were shown on the last frame, `bare` where the animation had them,
    // and `lean` how far each one has to go, on an arm, for it to be out of its own body.
    this.skin = skin;
    if (skin?.measured) this.measure(skin);
    /** Whether `a0` and `b0` of each capsule have the last frame that was shown. */
    this.known = false;
    /** For each limb, whether somebody is in its way: what holds it back is shown at once. */
    this.firm = [false, false, false, false];
    /** For each limb, seconds left of going back to the animation faster than usual, after having been stopped. */
    this.free = [0, 0, 0, 0];
    /** Left arm, right arm, left leg, right leg, trunk: whether it is held out, and may be stopped by somebody. */
    this.out = [false, false, true, true, true];
    this.push = { root: new Vector3(), limbs: [0, 1, 2, 3].map(() => new Vector3()) };
    this.total = { root: new Vector3(), limbs: [0, 1, 2, 3].map(() => new Vector3()) };
    this.shown = { root: new Vector3(), limbs: [0, 1, 2, 3].map(() => new Vector3()) };
    /** Where each correction was going on the last frame. */
    this.turn = { root: new Vector3(), limbs: [0, 1, 2, 3].map(() => new Vector3()) };
    this.centre = new Vector3();
    /** Metres the animation moved since the last frame, metres per second it goes at, pushes included, and the seconds it has been slower than `STILL`. */
    this.far = 0;
    this.speed = 0;
    this.quiet = 0;
    /** The same with whoever is close: metres per second, and from 0 to 1 whether all the animations are still. */
    this.stir = 0;
    this.calm = 0;
    /** How far the body was pushed on the last frame. */
    this.root = new Vector3();
    /** Whether anybody pushed it on this frame. */
    this.pushed = false;
    /** For each arm, the character whose hand it is holding, or null. */
    this.held = [null, null];
  }

  /** Reads how thick each part is on the skin, in the pose the model has now. */
  measure(skin) {
    for (const o of skin.outlines) o.refresh();
    const thighs = [this.bones.leftUpperLeg, this.bones.rightUpperLeg];
    const { head } = this.bones;
    for (const c of this.capsules) {
      this.locate(c, c.a, c.b);
      const bone = this.bones[c.from];
      if (c.part === 'core' || thighs.includes(bone)) {
        const own = skin.outlines.filter((o) => (c.from === 'head' ? o.bone === head : c.part === 'core' ? o.bone !== head && !thighs.includes(o.bone) : o.bone === bone));
        if (own.length) c.shape = new Shape(this, c, (p) => own.some((o) => skin.depthIn(o, p, 0) > 0), c.radius);
        if (c.shape) c.radius = c.shape.widest;
      } else if (c.part !== 'end') c.radius *= Math.min(2.2, Math.max(0.6, skin.limb(c.from, c.to, c.radius) / c.radius));
    }
  }

  /** The model was scaled: everything measured in metres goes with it. */
  resize(r) {
    this.scale *= r;
    for (const c of this.capsules) {
      c.radius *= r;
      c.shape?.resize(r);
    }
    this.shown.root.multiplyScalar(r);
    for (const l of this.shown.limbs) l.multiplyScalar(r);
    this.known = false;
  }

  /** Leaves the two ends of a capsule, in the pose the bones have now, in `a` and `b`. */
  locate(c, a, b) {
    a.setFromMatrixPosition(this.bones[c.from].matrixWorld);
    const to = this.bones[c.to];
    if (to) b.setFromMatrixPosition(to.matrixWorld);
    else {
      // No bone at the top of the head: follow the line of the neck. No finger bones: extend the forearm by half a hand.
      b.setFromMatrixPosition(this.bones[c.to === 'crown' ? 'chest' : c.from.replace('Hand', 'LowerArm')].matrixWorld);
      b.subVectors(a, b).setLength(0.09 * this.scale).add(a);
    }
  }

  /** Keeps the pose that is going to be shown: the next frame starts from here. */
  keep() {
    for (const c of this.capsules) this.locate(c, c.a0, c.b0);
    this.known = true;
  }

  /** Forgets the last frame, after a respawn or a cut. */
  reset() {
    this.known = false;
    this.quiet = this.calm = 0;
    this.firm.fill(false);
    this.free.fill(0);
    this.shown.root.set(0, 0, 0);
    for (const l of this.shown.limbs) l.set(0, 0, 0);
  }

  /** Counts how long the animation has been still. Once per frame, after `read(true)`. */
  watch(dt) {
    this.quiet = this.far < STILL * this.scale * dt ? this.quiet + dt : 0;
    this.calm = clamp01(this.quiet - 0.5);
    // Whoever is next to somebody that is being pushed has to follow, a little slower, so that a push that comes and goes gets smaller every time.
    this.stir = this.speed = dt > 0 ? Math.max(this.far, 0.8 * this.root.distanceTo(this.shown.root)) / dt : 0;
    this.root.copy(this.shown.root);
    this.pushed = false;
  }

  /** Reads where every part is. `ahead`: with the arms where the self-contact is going to leave them, going by the last frame. */
  read(ahead = false) {
    let far = 0;
    for (const c of this.capsules) {
      this.locate(c, c.a, c.b);
      if (ahead) {
        const [a, b] = c.bare;
        far = Math.max(far, a.distanceToSquared(c.a), b.distanceToSquared(c.b));
        a.copy(c.a);
        b.copy(c.b);
      }
      c.shape?.read(c);
      if (c.lean) for (const l of c.lean) l.set(0, 0, 0);
      if (ahead && this.skin && c.limb !== null && c.limb < 2) {
        // Two people side by side have both arms between them: an arm that has to leave its own body is not where the animation has it.
        const { carry } = this.skin.arms[c.limb];
        const k = c.part === 'upper' ? 0 : c.part === 'lower' ? 1 : 2;
        const { matrixWorld } = this.bones.hips;
        if (k > 0) c.a.add(turned(c.lean[0].copy(carry[k]), matrixWorld));
        c.b.add(turned(c.lean[1].copy(carry[k + 1]), matrixWorld));
      }
      c.half = c.a.distanceTo(c.b) / 2;
      c.middle.addVectors(c.a, c.b).multiplyScalar(0.5);
    }
    if (ahead) this.far = Math.sqrt(far);
    this.centre.setFromMatrixPosition(this.bones.hips.matrixWorld);
    this.total.root.set(0, 0, 0);
    for (const l of this.total.limbs) l.set(0, 0, 0);
    this.clearPush();
  }

  clearPush() {
    this.push.root.set(0, 0, 0);
    for (const l of this.push.limbs) l.set(0, 0, 0);
  }

  /** Files a push of `depth` along `normal * sign` under the part that has to move. `along` is where on the capsule it touched. */
  receive(capsule, along, depth, sign, straight = false) {
    const { root, limbs } = this.push;
    this.pushed = true;
    if (capsule.part === 'core' || capsule.part === 'upper') {
      const flat = Math.hypot(normal.x, normal.z) || 1;
      addOnce(root, (normal.x / flat) * sign, 0, (normal.z / flat) * sign, depth);
      if (capsule.part === 'core') return;
      depth *= 0.6;
    }
    if (capsule.lean) {
      // An arm that already rests on its own body has nowhere to go that way. It passes the push on, and it is the body that gives way:
      // with one solver taking the arm in and the other taking it out, it would never stop.
      now.lerpVectors(capsule.lean[0], capsule.lean[1], along);
      const size = now.length();
      if (size > 0.002 * this.scale) {
        const against = clamp01((-normal.dot(now) * sign) / size) * clamp01(size / (0.02 * this.scale));
        const flat = Math.hypot(normal.x, normal.z);
        if (against > 0 && flat > 0.3) {
          addOnce(root, (normal.x / flat) * sign, 0, (normal.z / flat) * sign, depth * against);
          depth *= 1 - against;
        }
      }
    }
    // Near the elbow or the knee, the end of the limb has to travel further to clear the same depth.
    const lever = capsule.part === 'end' || straight ? 1 : 1 / Math.max(0.35, along);
    addOnce(limbs[capsule.limb], normal.x * sign, normal.y * sign * (capsule.limb > 1 ? 0.5 : 1), normal.z * sign, depth * lever);
  }

  /**
   * Starts from the correction that is already there, fading. Measuring the bare animation and letting the old correction leave on its own
   * pushes an arm into whoever arrived in the meantime.
   */
  carry(keep) {
    this.push.root.copy(this.shown.root).multiplyScalar(keep);
    // An arm that was let go has nothing to stay away from.
    this.push.limbs.forEach((l, i) => l.copy(this.shown.limbs[i]).multiplyScalar(this.free[i] > 0 ? keep ** 2.5 : keep));
    this.advance();
  }

  /** Moves the measured capsules by what this round decided, so that the next round starts from there. */
  advance() {
    const { root, limbs } = this.push;
    this.total.root.add(root);
    limbs.forEach((l, i) => this.total.limbs[i].add(l));
    for (const c of this.capsules) {
      c.a.add(root);
      c.b.add(root);
      c.middle.add(root);
      if (c.limb === null) continue;
      const l = limbs[c.limb];
      c.a.addScaledVector(l, c.part === 'end' ? 1 : c.part === 'lower' ? 0.45 : 0);
      c.b.addScaledVector(l, c.part === 'upper' ? 0.45 : 1);
      c.middle.addVectors(c.a, c.b).multiplyScalar(0.5);
    }
    this.clearPush();
  }
}

/** Adds only what is still missing in that direction: ten capsules pushing the same way are one push, not ten. */
function addOnce(acc, x, y, z, amount) {
  const size = Math.hypot(x, y, z);
  if (size < 1e-9) return;
  const already = Math.max(0, (acc.x * x + acc.y * y + acc.z * z) / size);
  const missing = amount - already;
  if (missing > 0) {
    acc.x += (x / size) * missing;
    acc.y += (y / size) * missing;
    acc.z += (z / size) * missing;
  }
}

/** Two forearms and hands that hold each other are placed by the hold. Pushing them apart as well would open it. */
const holding = (A, p, B, q) => p.limb < 2 && q.limb < 2 && p.limb !== null && q.limb !== null && p.part !== 'upper' && q.part !== 'upper' && A.held[p.limb] === B && B.held[q.limb] === A;

/** Arms and feet: what is thin or fast enough to get to the other side of somebody between two frames. */
const quick = (c) => c.limb !== null && (c.part === 'end' || (c.part === 'lower' && c.limb < 2));
/** What is followed on its way from one frame to the next, and not only where it is: arms against arms, heads and trunks, and feet against heads and trunks. */
const followed = (p, q) => (p.limb === null ? quick(q) : q.limb === null ? quick(p) : p.limb < 2 && q.limb < 2 && quick(p) && quick(q));
/** Metres per second, for an adult, from which a limb that arrives is stopped at once and not eased. */
const ARRIVES = 1.5;
/** How high a forearm has to point, from -1 straight down to 1 straight up, to be held out to somebody. Arms that swing at the side of the body only brush. */
const HELD_OUT = -0.45;
/** Cosine of the angle within which two parts meet head on. Beyond it, they slide along each other. */
const HEAD_ON = 0.7;
/** Cosine of the angle to the line between the two of them within which a part comes from the side of its owner. */
const OWN_SIDE = 0.35;
/** Metres per second two characters may pass by each other at. Faster than this, what crosses is the characters and not their arms. */
const PASSING = 4;
/** How far a limb may be held back, in metres of an adult. */
const LIMB = 0.4;
/** Seconds a limb is held where it was stopped. After it, the usual contact takes over. */
const HELD = 0.6;

/** The way from a place of `q` to a place of `p`. */
const apart = (p, q, s, t, out) => out.lerpVectors(p.a, p.b, s).sub(now.lerpVectors(q.a, q.b, t));

/**
 * One limb that went, or was about to go, through somebody between two frames. It is held where it touched, on the side it came from,
 * for as long as the animation has it on the other side.
 */
class Stop {
  constructor(A, B, p, q) {
    Object.assign(this, { A, B, p, q, s: near.s, t: near.t });
    /** From one to the other, as they touched. */
    this.gap = new Vector3();
    /** The way it was going, backwards. */
    this.axis = approach.clone();
    /** How much of it is being held, from 1 to 0. */
    this.weight = 1;
    this.line = new Vector3().subVectors(B.centre, A.centre).setY(0);
    this.time = 0;
    /** Let go before the animation came back: what is left of it is not to be stopped on the way back. */
    this.over = false;
  }

  is(A, p, B, q) {
    return (this.A === A && this.B === B && this.p.limb === p.limb && this.q.limb === q.limb) || (this.A === B && this.B === A && this.p.limb === q.limb && this.q.limb === p.limb);
  }

  /** Whether the usual contact has to leave this pair of parts alone. */
  has(A, p, B, q) {
    if (this.over || !this.is(A, p, B, q) || !followed(p, q)) return false;
    return (this.p.limb !== null && this.q.limb !== null) || p === this.p || p === this.q || q === this.p || q === this.q;
  }

  /** Reads the animation, before any correction. Returns false when there is nothing left to do. */
  refresh(dt) {
    const { A, B, p, q, gap, line } = this;
    if (!A.known || !B.known || (p.limb < 2 && q.limb < 2 && p.limb !== null && q.limb !== null && A.held[p.limb] === B && B.held[q.limb] === A)) return false;
    // The two of them may be turning: the side turns with them.
    now.subVectors(B.centre, A.centre).setY(0);
    if (now.lengthSq() * line.lengthSq() > 1e-9 * A.scale ** 4) {
      const turn = Math.atan2(line.z * now.x - line.x * now.z, line.x * now.x + line.z * now.z);
      gap.applyAxisAngle(UP, turn);
      this.axis.applyAxisAngle(UP, turn);
    }
    line.copy(now);
    this.time += dt;
    const touch = gap.length();
    apart(p, q, this.s, this.t, way);
    if (this.over) return this.time < 0.5 || (this.time < 2 && way.length() < 3 * touch);
    way.sub(gap);
    // How far through it wants to go, and how far to the side of the way it was coming by.
    if (way.dot(this.axis) >= 0) return false;
    const aside = off(way, this.axis, gap);
    // An arm that goes back does it around the other one. It is let go little by little.
    const round = clamp01((aside / touch - 1) / 2);
    this.weight = Math.min(this.weight, 1 - round * round * (3 - 2 * round));
    const most = LIMB * ((p.limb !== null) * A.scale + (q.limb !== null) * B.scale);
    // It is out of the way, it insists on being too far, or it has been there for a while.
    if (this.weight <= 0 || way.length() > most || this.time > HELD) {
      this.over = true;
      this.time = 0;
    }
    return true;
  }

  /**
   * Pushes both back to where they touched. The hands turn meanwhile: what touched may be a finger tip, and the wrists stay on their side too.
   * @param {number} air metres left between the two
   */
  push(air) {
    const { A, B, p, q, s, t, gap } = this;
    const touch = gap.length();
    way.copy(gap).divideScalar(touch);
    // Along the way they came from, and across it.
    normal.copy(gap).sub(apart(p, q, s, t, p1));
    let depth = normal.dot(way);
    normal.addScaledVector(way, -depth);
    if (p.limb !== null && q.limb !== null) {
      for (const x of A.capsules) {
        if (x.limb !== p.limb || !quick(x)) continue;
        for (const y of B.capsules) if (y.limb === q.limb && quick(y)) depth = Math.max(depth, behind(x, y, x.radius + y.radius + air));
      }
    }
    normal.addScaledVector(way, depth);
    const length = normal.length();
    const far = length * this.weight;
    if (far < 1e-4 * A.scale) return false;
    normal.divideScalar(length);
    const share = p.give / (p.give + q.give);
    A.receive(p, s, far * share, 1, true);
    B.receive(q, t, far * (1 - share), -1, true);
    return true;
  }
}

/** How far `v` is, backwards, from the way between `a`, which is a unit, and `b`: what is anywhere from one to the other is straight through. */
function off(v, a, b) {
  p1.copy(b).normalize();
  const cos = a.dot(p1);
  const [x, y] = [-v.dot(a), -v.dot(p1)];
  const least = Math.min(x > 0 ? Math.sqrt(Math.max(0, v.lengthSq() - x * x)) : v.length(), y > 0 ? Math.sqrt(Math.max(0, v.lengthSq() - y * y)) : v.length());
  const den = 1 - cos * cos;
  // Between the two: only what leaves the plane of both counts.
  if (den > 1e-6 && x - y * cos > 0 && y - x * cos > 0) return Math.sqrt(Math.max(0, v.lengthSq() - (x * x + y * y - 2 * x * y * cos) / den));
  return least;
}

/** Metres `p` has to go along `way` to be on that side of `q`, or 0 if it is there or beside it. */
function behind(p, q, touch) {
  p1.copy(p.a).addScaledVector(way, -p.a.dot(way));
  p2.copy(p.b).addScaledVector(way, -p.b.dot(way));
  q1.copy(q.a).addScaledVector(way, -q.a.dot(way));
  q2.copy(q.b).addScaledVector(way, -q.b.dot(way));
  const { s, t, distance } = closestSegments(p1, p2, q1, q2, inner, innerNear);
  if (distance >= touch) return 0;
  const [pa, pb, qa, qb] = [p.a.dot(way), p.b.dot(way), q.a.dot(way), q.b.dot(way)];
  return Math.sqrt(touch * touch - distance * distance) - (pa + (pb - pa) * s) + (qa + (qb - qa) * t);
}

/**
 * Whether `p` went through `q` since the last frame, or arrived at it too fast to be eased. Returns how much of the way they had gone when they met,
 * from 0 to 1, or -1. Leaves the side `p` came from in `way` and where they met in `near`.
 */
function met(p, q, touch, arrives) {
  const arms = p.limb !== null && q.limb !== null;
  const travel = p.moved + q.moved;
  const far = closestSegments(p.a, p.b, q.a, q.b).distance;
  if (far - touch > travel) return -1;
  now.copy(normal);
  const before = closestSegments(p.a0, p.b0, q.a0, q.b0).distance;
  // They were already mixed up: nobody can tell which side is which.
  if (before < 0.5 * touch) return -1;
  way.copy(normal);
  let { s, t } = near;
  const turned = way.dot(now) < 0.5 * before * far;
  // On its way in, but slowly enough, or not far enough. A trunk and a head are thick: nothing gets to the middle of them in one frame without going through.
  if (!turned && (!arms || touch - far < 0.3 * touch || before - far < arrives)) return -1;
  let least = Math.min(before, far);
  let when = before >= touch ? 1 : 0;
  const steps = Math.min(16, Math.ceil((2 * travel) / touch));
  for (let i = 1; i < steps; i++) {
    const k = i / steps;
    const { distance } = closestSegments(p1.lerpVectors(p.a0, p.a, k), p2.lerpVectors(p.b0, p.b, k), q1.lerpVectors(q.a0, q.a, k), q2.lerpVectors(q.b0, q.b, k));
    least = Math.min(least, distance);
    if (when < 1) continue;
    // How they were about to touch.
    if (distance >= touch) {
      way.copy(normal);
      ({ s, t } = near);
    } else when = k;
  }
  // Nobody knows by where they went between two frames: the longer the way, the less.
  if (least > Math.min(touch, 0.6 * touch + 0.05 * travel)) return -1;
  way.normalize();
  // From where to where, seen from the place of the other one that they touch.
  approach.lerpVectors(p.a0, p.b0, s).sub(p1.lerpVectors(q.a0, q.b0, t)).sub(p1.lerpVectors(p.a, p.b, s)).add(p1.lerpVectors(q.a, q.b, t)).normalize();
  if (approach.dot(way) < HEAD_ON) return -1;
  near.s = s;
  near.t = t;
  return when;
}

/** Finds the limbs that have to be stopped on this frame. */
function findStops(stops, pairs, margin, dt) {
  for (const s of new Set(pairs.flat())) {
    for (const c of s.capsules) {
      c.moved = Math.max(c.a.distanceTo(c.a0), c.b.distanceTo(c.b0));
      if (c.part === 'lower' && c.limb < 2) s.out[c.limb] = c.b.y - c.a.y > HELD_OUT * 2 * c.half;
    }
  }
  for (const [A, B] of pairs) {
    if (!A.known || !B.known) continue;
    const size = (A.scale + B.scale) / 2;
    const [a, b] = [A.capsules[0], B.capsules[0]];
    if (now.subVectors(a.a, a.a0).sub(b.a).add(b.a0).length() > PASSING * dt * size) continue;
    const found = [];
    const air = margin * size;
    const line = new Vector3().subVectors(A.centre, B.centre).setY(0);
    if (line.length() < 0.1 * size) continue;
    line.normalize();
    for (const p of A.capsules) {
      if (!A.out[p.limb ?? 4]) continue;
      for (const q of B.capsules) {
        if (!B.out[q.limb ?? 4] || !followed(p, q) || beyond(p, q, p.radius + q.radius + p.moved + q.moved) || holding(A, p, B, q) || stops.some((c) => c.is(A, p, B, q))) continue;
        const when = met(p, q, (p.shape?.mean ?? p.radius) + (q.shape?.mean ?? q.radius) + air, ARRIVES * dt * size);
        // Each one stays on its own side. Two arms that were already past each other are free to come back.
        if (when < 0 || way.dot(line) < OWN_SIDE) continue;
        const same = found.findIndex((c) => c.is(A, p, B, q));
        if (same >= 0 && found[same].when <= when) continue;
        const stop = new Stop(A, B, p, q);
        stop.gap.copy(way).multiplyScalar(thickness(p, q, stop.s, stop.t, way) + air);
        stop.when = when;
        if (same >= 0) found[same] = stop;
        else found.push(stop);
      }
    }
    stops.push(...found);
  }
}

/**
 * Decides how far each character has to move so that nobody is inside anybody. Changes `state.total`, touches no bone.
 * `stops` is what the caller keeps from one frame to the next: the limbs that would have gone through somebody, and the side each one came from.
 */
export function resolveContacts(states, { iterations = 3, margin = 0.01, release = 9, swept = true } = {}, dt = 0, stops = []) {
  const pairs = [];
  for (const s of states) {
    s.read(true);
    s.watch(dt);
  }
  for (let i = 0; i < states.length; i++) {
    for (let j = i + 1; j < states.length; j++) {
      const A = states[i];
      const B = states[j];
      const reach = 1.05 * (A.scale + B.scale);
      if ((A.centre.x - B.centre.x) ** 2 + (A.centre.z - B.centre.z) ** 2 < reach * reach && Math.abs(A.centre.y - B.centre.y) < 2 * reach) pairs.push([A, B]);
    }
  }
  for (const [A, B] of pairs) {
    A.calm = Math.min(A.calm, clamp01(B.quiet - 0.5));
    B.calm = Math.min(B.calm, clamp01(A.quiet - 0.5));
    A.stir = Math.max(A.stir, B.speed);
    B.stir = Math.max(B.stir, A.speed);
  }
  if (dt > 0) {
    for (let n = stops.length - 1; n >= 0; n--) if (!states.includes(stops[n].A) || !states.includes(stops[n].B) || !stops[n].refresh(dt)) stops.splice(n, 1);
    for (const s of states) s.carry(Math.exp(-dt * release));
    if (swept) findStops(stops, pairs, margin, dt);
    else stops.length = 0;
  }
  for (const s of states) {
    s.firm.fill(false);
    s.free.forEach((x, i) => (s.free[i] = Math.max(0, x - dt)));
  }
  const held = stops.filter((c) => !c.over);
  for (const { A, B, p, q } of held) {
    if (p.limb !== null) A.firm[(A.free[p.limb] = 0.3, p.limb)] = true;
    if (q.limb !== null) B.firm[(B.free[q.limb] = 0.3, q.limb)] = true;
  }
  let contacts = 0;
  for (let round = 0; round < iterations && pairs.length; round++) {
    let any = false;
    for (const c of held) {
      if (!c.push((margin * (c.A.scale + c.B.scale)) / 2)) continue;
      any = true;
      if (round === 0) contacts++;
    }
    for (const [A, B] of pairs) {
      const air = (margin * (A.scale + B.scale)) / 2;
      for (const p of A.capsules) {
        for (const q of B.capsules) {
          const touch = p.radius + q.radius + air;
          if (beyond(p, q, touch) || holding(A, p, B, q) || (held.length && held.some((c) => c.has(A, p, B, q)))) continue;
          let { s, t, distance } = closestSegments(p.a, p.b, q.a, q.b);
          let depth = touch - distance;
          if (depth <= 0) continue;
          if (p.shape || q.shape) {
            ({ s, t, distance, depth } = deepest(p, q, air));
            if (depth <= 0) continue;
          }
          any = true;
          if (round === 0) contacts++;
          if (distance < 1e-3 * A.scale) {
            // Exactly on top of each other: any direction will do, as long as it is always the same one.
            normal.set(A.centre.x - B.centre.x, 0, A.centre.z - B.centre.z);
            if (normal.length() < 1e-4 * A.scale) normal.set(1, 0, 0);
          }
          normal.normalize();
          const share = p.give / (p.give + q.give);
          A.receive(p, s, depth * share, 1);
          B.receive(q, t, depth * (1 - share), -1);
        }
      }
    }
    if (!any) break;
    for (const s of states) s.advance();
  }
  return contacts;
}

/** Depth, in metres, of the worst overlap between two characters in their current pose. Useful for tests and for tuning. */
export function measureOverlap(a, b) {
  a.read();
  b.read();
  let worst = 0;
  for (const p of a.capsules) {
    for (const q of b.capsules) {
      if (holding(a, p, b, q)) continue;
      const { distance } = closestSegments(p.a, p.b, q.a, q.b);
      if (p.radius + q.radius - distance > worst) worst = Math.max(worst, p.shape || q.shape ? deepest(p, q, 0).depth : p.radius + q.radius - distance);
    }
  }
  return worst;
}
