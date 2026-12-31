import { Matrix4, Quaternion, Vector3 } from 'three';
import { nth } from './rig.js';
import { rotateWorld } from './ik.js';

const ROWS = 7;
const SECTORS = 16;
const TAU = Math.PI * 2;
/** Metres per second at which a correction may grow, for an adult. */
const PUSH_SPEED = 4.5;
const v = new Vector3();
const w = new Vector3();
const n = new Vector3();
const q = new Quaternion();
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * The outline of one bone, measured on the skin: how far the body goes from the bone at each height and in each direction.
 * A chest is wide and shallow, a belly is not: one radius for the whole torso is always wrong somewhere.
 * Everything is kept in the space of the bone, so it follows the spine when it bends.
 */
export class Outline {
  /** @param {import('three').Object3D} bone @param {Vector3} axis from the bone to the next one, in bone space @param {number[]} points x, y, z of the skin in bone space */
  constructor(bone, axis, points, whole = false) {
    this.bone = bone;
    this.length = axis.length();
    this.axis = axis.clone().normalize();
    this.side = new Vector3(1, 0, 0);
    if (Math.abs(this.axis.x) > 0.8) this.side.set(0, 0, 1);
    this.side.addScaledVector(this.axis, -this.side.dot(this.axis)).normalize();
    this.front = new Vector3().crossVectors(this.axis, this.side);
    this.inverse = new Matrix4();
    this.scale = 1;
    const along = [];
    for (let i = 0; i < points.length; i += 3) along.push(v.fromArray(points, i).dot(this.axis));
    const sorted = [...along].sort((a, b) => a - b);
    this.low = sorted[0] ?? 0;
    this.high = sorted.at(-1) ?? this.length;
    // Few polygons leave rings without a vertex: the next bone starts where this one ends, with no hole between them.
    if (whole) {
      this.low = Math.min(this.low, 0);
      this.high = Math.max(this.high, this.length);
    }
    const bins = Array.from({ length: ROWS * SECTORS }, () => []);
    along.forEach((h, i) => {
      v.fromArray(points, i * 3);
      const x = v.dot(this.side);
      const y = v.dot(this.front);
      const row = Math.round(((h - this.low) / (this.high - this.low || 1)) * (ROWS - 1));
      const sector = Math.round((Math.atan2(y, x) / TAU + 1) * SECTORS) % SECTORS;
      bins[row * SECTORS + sector].push(Math.hypot(x, y));
    });
    // The 85th percentile: a stray vertex, such as a strap, does not make the body fatter.
    this.radius = Float32Array.from(bins, (b) => (b.length ? b.sort((p, r) => p - r)[Math.floor((b.length - 1) * 0.85)] : -1));
    this.fill();
    this.widest = Math.max(...this.radius);
  }

  /** Directions without skin, such as the armpit side of a chest, take the value of their neighbours. */
  fill() {
    const r = this.radius;
    for (let row = 0; row < ROWS; row++) {
      const line = r.slice(row * SECTORS, (row + 1) * SECTORS);
      if (line.every((x) => x < 0)) continue;
      for (let s = 0; s < SECTORS; s++) {
        if (line[s] >= 0) continue;
        let a = 1;
        let b = 1;
        while (line[(s - a + SECTORS) % SECTORS] < 0) a++;
        while (line[(s + b) % SECTORS] < 0) b++;
        r[row * SECTORS + s] = (line[(s - a + SECTORS) % SECTORS] * b + line[(s + b) % SECTORS] * a) / (a + b);
      }
    }
    for (let row = 0; row < ROWS; row++) {
      if (r[row * SECTORS] >= 0) continue;
      const near = [...Array(ROWS).keys()].filter((k) => r[k * SECTORS] >= 0).sort((a, b) => Math.abs(a - row) - Math.abs(b - row))[0];
      for (let s = 0; s < SECTORS; s++) r[row * SECTORS + s] = near === undefined ? 0 : r[near * SECTORS + s];
    }
  }

  at(height, angle) {
    const y = clamp((height - this.low) / (this.high - this.low || 1), 0, 1) * (ROWS - 1);
    const x = ((angle / TAU) % 1 + 1) * SECTORS;
    const y0 = Math.min(ROWS - 2, Math.floor(y));
    const x0 = Math.floor(x);
    const fy = y - y0;
    const fx = x - x0;
    const g = (row, s) => this.radius[row * SECTORS + (s % SECTORS)];
    return (g(y0, x0) * (1 - fx) + g(y0, x0 + 1) * fx) * (1 - fy) + (g(y0 + 1, x0) * (1 - fx) + g(y0 + 1, x0 + 1) * fx) * fy;
  }

  /** Reads where the bone is now. Once per frame. */
  refresh() {
    this.inverse.copy(this.bone.matrixWorld).invert();
    this.scale = v.setFromMatrixScale(this.bone.matrixWorld).x;
  }

  /** Height and angle of a world point around this bone. */
  locate(point, out) {
    v.copy(point).applyMatrix4(this.inverse);
    out.height = v.dot(this.axis);
    const x = v.dot(this.side);
    const y = v.dot(this.front);
    out.distance = Math.hypot(x, y);
    out.angle = Math.atan2(y, x);
    return out;
  }

  /** World direction pointing out of the body at `angle`. */
  outward(angle, out) {
    return out.copy(this.side).multiplyScalar(Math.cos(angle)).addScaledVector(this.front, Math.sin(angle)).transformDirection(this.bone.matrixWorld);
  }
}

/** Applies the rotation and scale of a matrix to a displacement. */
export function turned(d, m) {
  const e = m.elements;
  return d.set(e[0] * d.x + e[4] * d.y + e[8] * d.z, e[1] * d.x + e[5] * d.y + e[9] * d.z, e[2] * d.x + e[6] * d.y + e[10] * d.z);
}

const here = { height: 0, distance: 0, angle: 0 };
const before = { height: 0, distance: 0, angle: 0 };

/** Groups the skin by the bone that moves it. Returns bone -> [x, y, z, ...] in the space of that bone. */
export function skinByBone(model) {
  const groups = new Map();
  const m = new Matrix4();
  const p = new Vector3();
  model.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const into = mesh.skeleton.boneInverses.map((inverse) => inverse.clone().multiply(mesh.bindMatrix));
    // Twelve thousand points are plenty for sixteen directions.
    const step = Math.max(1, Math.floor(position.count / 12000));
    for (let i = 0; i < position.count; i += step) {
      let best = 0;
      let weight = 0;
      for (let k = 0; k < 4; k++) {
        const x = nth(skinWeight, i, k);
        if (x > weight) {
          weight = x;
          best = nth(skinIndex, i, k);
        }
      }
      // Skin shared by two bones, as around a joint, says little about either.
      if (weight < 0.55) continue;
      const bone = mesh.skeleton.bones[best];
      p.fromBufferAttribute(position, i).applyMatrix4(m.copy(into[best]));
      if (!groups.has(bone)) groups.set(bone, []);
      groups.get(bone).push(p.x, p.y, p.z);
    }
  });
  return groups;
}

/**
 * Skin of the trunk, bone by bone of the spine, by where it is and not by which bone moves it.
 * With soft weights, a bone in the middle of the spine is the strongest one on a strip of a few millimetres, and the waist would have a hole.
 * @returns {Map<import('three').Object3D, number[]>} x, y, z in the space of each bone
 */
function trunkSkin(model, column) {
  const groups = new Map(column.map((b) => [b, []]));
  const p = new Vector3();
  model.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const { bones, boneInverses } = mesh.skeleton;
    const parts = column.flatMap((bone, i) => {
      const k = bones.indexOf(bone);
      const next = column[i + 1];
      if (k < 0 || !next) return [];
      const axis = next.position.clone();
      const length = axis.length();
      return length > 1e-9 ? [{ bone, into: boneInverses[k].clone().multiply(mesh.bindMatrix), axis: axis.divideScalar(length), length }] : [];
    });
    if (!parts.length) return;
    const own = new Set(column.map((b) => bones.indexOf(b)));
    const step = Math.max(1, Math.floor(position.count / 12000));
    for (let i = 0; i < position.count; i += step) {
      let weight = 0;
      for (let k = 0; k < 4; k++) if (own.has(nth(skinIndex, i, k))) weight += nth(skinWeight, i, k);
      if (weight < 0.55) continue;
      for (const { bone, into, axis, length } of parts) {
        p.fromBufferAttribute(position, i).applyMatrix4(into);
        const h = p.dot(axis) / length;
        if (h > -0.1 && h < 1.1) groups.get(bone).push(p.x, p.y, p.z);
      }
    }
  });
  return groups;
}

/** Local rotation of every bone in the pose the skin was attached in. */
function restPose(model) {
  const rest = new Map();
  const m = new Matrix4();
  model.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { bones, boneInverses } = mesh.skeleton;
    bones.forEach((bone, i) => {
      const parent = bones.indexOf(bone.parent);
      if (parent < 0 || rest.has(bone)) return;
      m.copy(boneInverses[parent]).multiply(boneInverses[i].clone().invert());
      rest.set(bone, new Quaternion().setFromRotationMatrix(m.extractRotation(m)));
    });
  });
  return rest;
}

/** Radius of a limb at a few points along it: the middle value of the skin around each one. */
function limbRadii(points, axis, stations, fallback) {
  const length = axis.length();
  const u = axis.clone().normalize();
  return stations.map((t) => {
    const near = [];
    for (let i = 0; i < points.length; i += 3) {
      v.fromArray(points, i);
      const h = v.dot(u);
      if (Math.abs(h / length - t) < 0.2) near.push(Math.sqrt(Math.max(0, v.lengthSq() - h * h)));
    }
    if (near.length < 6) return fallback;
    return near.sort((a, b) => a - b)[near.length >> 1];
  });
}

/** Where the particles sit, as [segment, position along it, softness in metres of an adult]. Segments: 0 upper arm, 1 forearm, 2 hand. */
const PARTICLES = [
  // The first part of the arm grows out of the torso: it always touches it.
  [0, 0.55, 0.03],
  [0, 0.8, 0.018],
  [1, 0, 0.012],
  [1, 0.3, 0.006],
  [1, 0.6, 0.004],
  [1, 0.85, 0.003],
  [2, 0.05, 0.002],
  [2, 0.35, 0.002],
  [2, 0.65, 0.002],
  [2, 0.95, 0.002],
];
/** Share of a push taken by the two ends of the bone. The shoulder is fixed. */
const INV = [0, 1, 1, 1];

class Arm {
  constructor(body, side, skin, rest, scale) {
    const { bones } = body;
    this.upper = bones[`${side}UpperArm`];
    this.lower = bones[`${side}LowerArm`];
    this.hand = bones[`${side}Hand`];
    const handSkin = [];
    this.hand.traverse((b) => {
      const points = skin.get(b);
      if (!points) return;
      // Fingers are separate bones: bring their skin to the space of the hand, in the bind pose.
      const m = new Matrix4();
      for (let o = b; o !== this.hand; o = o.parent) m.premultiply(new Matrix4().compose(o.position, rest.get(o) ?? o.quaternion, o.scale));
      for (let i = 0; i < points.length; i += 3) handSkin.push(...v.fromArray(points, i).applyMatrix4(m).toArray());
    });
    /** Skin of the hand and fingers, in hand space. Read by the holds, to know where the palm ends. */
    this.skin = Float32Array.from(handSkin);
    const world = (o) => o.getWorldScale(new Vector3()).x;
    const finger = bones[`${side}Finger`];
    /** Point of the hand, close to the finger tips, in hand space. */
    this.tip = new Vector3();
    if (handSkin.length > 30) {
      for (let i = 0; i < handSkin.length; i += 3) this.tip.add(v.fromArray(handSkin, i));
      this.tip.normalize();
      const reach = [];
      for (let i = 0; i < handSkin.length; i += 3) reach.push(v.fromArray(handSkin, i).dot(this.tip));
      this.tip.multiplyScalar(reach.sort((a, b) => a - b)[Math.floor(reach.length * 0.93)]);
    } else if (finger) this.hand.worldToLocal(this.tip.setFromMatrixPosition(finger.matrixWorld));
    else this.tip.copy(this.hand.position).setLength((0.13 * scale) / world(this.hand));
    const at = (k) => PARTICLES.filter((p) => p[0] === k).map((p) => p[1]);
    const radii = [
      limbRadii(skin.get(this.upper) ?? [], this.lower.position, at(0), (0.045 * scale) / world(this.upper)).map((r) => r * world(this.upper)),
      limbRadii(skin.get(this.lower) ?? [], this.hand.position, at(1), (0.037 * scale) / world(this.lower)).map((r) => r * world(this.lower)),
      // A hand is flat: half of its thickness, not half of its width.
      at(2).map(() => 0.016 * scale),
    ];
    // Armour and thick sleeves fold on themselves, and the animation was made for the arm inside them. An arm is not pushed away by its clothes.
    const bulk = (bone, radius) => (bone === 0 ? 1 : bone === 1 ? 0.5 : 0) * Math.max(0, radius - 0.055 * scale);
    const seen = [0, 0, 0];
    this.particles = PARTICLES.map(([bone, t, soft]) => ({ bone, t, soft: soft * scale + bulk(bone, radii[bone][seen[bone]]), radius: radii[bone][seen[bone]++], now: new Vector3(), last: new Vector3(), known: false }));
    this.nodes = [0, 1, 2, 3].map(() => new Vector3());
    this.start = [0, 1, 2, 3].map(() => new Vector3());
    this.lengths = [0, 0, 0];
    /** What was moved in the last frame, in hip space. */
    this.carry = [0, 1, 2, 3].map(() => new Vector3());
    /** Where it was before being corrected in the last frame, in hip space, the metres it has moved since, and from 0 to 1 how much it is kept from changing. */
    this.was = [0, 1, 2, 3].map(() => new Vector3());
    this.moved = 0;
    this.calm = 0;
  }

  read() {
    const [s, e, h, t] = this.nodes;
    s.setFromMatrixPosition(this.upper.matrixWorld);
    e.setFromMatrixPosition(this.lower.matrixWorld);
    h.setFromMatrixPosition(this.hand.matrixWorld);
    t.copy(this.tip).applyMatrix4(this.hand.matrixWorld);
    this.nodes.forEach((x, i) => this.start[i].copy(x));
    for (let i = 0; i < 3; i++) this.lengths[i] = this.nodes[i].distanceTo(this.nodes[i + 1]);
  }

  place(p) {
    return p.now.lerpVectors(this.nodes[p.bone], this.nodes[p.bone + 1], p.t);
  }

  /** Moves the ends of the bone so that the particle on it moves by `amount` along `direction`. */
  push(p, direction, amount) {
    const a = (1 - p.t) * INV[p.bone];
    const b = p.t * INV[p.bone + 1];
    const k = amount / Math.max(a * a + b * b, 0.2);
    this.nodes[p.bone].addScaledVector(direction, a * k);
    this.nodes[p.bone + 1].addScaledVector(direction, b * k);
  }

  /** Bones do not stretch. */
  keepLengths() {
    for (let i = 0; i < 3; i++) {
      const a = this.nodes[i];
      const b = this.nodes[i + 1];
      v.subVectors(b, a);
      const now = v.length() || 1e-6;
      const miss = (now - this.lengths[i]) / now;
      const share = INV[i] === 0 ? 0 : i === 2 ? 0.15 : 0.35;
      a.addScaledVector(v, miss * share);
      b.addScaledVector(v, -miss * (1 - share));
    }
  }

  apply() {
    let moved = 0;
    for (let i = 1; i < 4; i++) moved = Math.max(moved, this.nodes[i].distanceToSquared(this.start[i]));
    if (moved < 1e-8 * this.lengths[0] ** 2) return false;
    const chain = [this.upper, this.lower, this.hand];
    for (let i = 0; i < 3; i++) {
      v.setFromMatrixPosition(chain[i].matrixWorld);
      if (i < 2) w.setFromMatrixPosition(chain[i + 1].matrixWorld);
      else w.copy(this.tip).applyMatrix4(this.hand.matrixWorld);
      w.sub(v).normalize();
      n.subVectors(this.nodes[i + 1], this.nodes[i]).normalize();
      rotateWorld(chain[i], q.setFromUnitVectors(w, n));
    }
    return true;
  }
}

/** Keeps the arms of one character out of its own torso, neck, head, thighs and other arm. */
export class SelfContact {
  constructor(body, { hands = false } = {}) {
    const { bones, model, scale } = body;
    const skin = skinByBone(model);
    // The animation may already have moved the fingers.
    const rest = restPose(model);
    this.scale = scale;
    this.hips = bones.hips;
    this.hands = hands;
    /** Whether the outlines come from the skin. Without a skinned mesh, they are the ovals of an average adult. */
    this.measured = skin.size > 0;
    this.outlines = [];
    // From the head down to the hips, whatever the number of bones of the spine.
    const column = [];
    for (let b = bones.head; b && b !== bones.hips.parent; b = b.parent) column.unshift(b);
    // The head is not part of it: it has its own skin, and hair and ears would make the neck fatter.
    const trunk = trunkSkin(model, column);
    column.forEach((bone, i) => {
      const next = column[i + 1];
      const axis = next ? next.position.clone() : bone.position.clone();
      if (axis.lengthSq() < 1e-12) return;
      const own = (skin.get(bone) ?? []).concat(bone === bones.head ? [] : trunk.get(bone));
      this.add(bone, axis, own, i === column.length - 1 ? [0.085, 0.1] : next === bones.head ? [0.06, 0.06] : [0.13, 0.105], bone !== bones.head);
    });
    for (const side of ['left', 'right']) this.add(bones[`${side}UpperLeg`], bones[`${side}LowerLeg`].position.clone(), [...(skin.get(bones[`${side}UpperLeg`]) ?? [])], [0.075, 0.08]);
    this.arms = ['left', 'right'].map((side) => new Arm(body, side, skin, rest, scale));
    /** @internal Thickness of a limb all along it, in metres. For the contact with others, clothes and armour included. */
    this.limb = (from, to, usual) => {
      const size = bones[from].getWorldScale(new Vector3()).x;
      const radii = limbRadii(skin.get(bones[from]) ?? [], bones[to].position, [0.2, 0.4, 0.6, 0.8], usual / size);
      return (radii.reduce((x, y) => x + y, 0) / radii.length) * size;
    };
    this.inverse = new Matrix4();
    /** Deepest contact found in the last frame, before correcting, in metres. */
    this.depth = 0;
  }

  add(bone, axis, points, [wide, deep], whole = false) {
    if (points.length < 90) {
      // Too little skin to measure: an oval of the size of an adult.
      const s = this.scale / bone.getWorldScale(new Vector3()).x;
      const o = new Outline(bone, axis, []);
      points = [];
      for (let row = 0; row < ROWS; row++) {
        for (let k = 0; k < SECTORS; k++) {
          const a = (k / SECTORS) * TAU;
          v.copy(axis).multiplyScalar(row / (ROWS - 1)).addScaledVector(o.side, Math.cos(a) * wide * s).addScaledVector(o.front, Math.sin(a) * deep * s);
          points.push(v.x, v.y, v.z);
        }
      }
    }
    this.outlines.push(new Outline(bone, axis, points, whole));
  }

  /** The model was scaled. The outlines are kept in the space of the bones, which already goes with it. */
  resize(r) {
    this.scale *= r;
    for (const arm of this.arms) {
      for (const p of arm.particles) {
        p.radius *= r;
        p.soft *= r;
      }
    }
  }

  reset() {
    for (const arm of this.arms) {
      for (const p of arm.particles) p.known = false;
      for (const c of arm.carry) c.set(0, 0, 0);
      arm.moved = arm.calm = 0;
    }
  }

  /**
   * How deep the arms are inside the body in the current pose, in metres, by the measured outline.
   * @returns {{hand: number, forearm: number, upperArm: number, arms: number}} `arms` is one arm inside the other
   */
  measure() {
    const worst = [0, 0, 0];
    for (const o of this.outlines) o.refresh();
    for (const arm of this.arms) {
      arm.read();
      for (const p of arm.particles) for (const o of this.outlines) worst[p.bone] = Math.max(worst[p.bone], this.depthIn(o, arm.place(p), p.radius));
    }
    let arms = 0;
    for (const k of [0, 1]) {
      const other = this.arms[1 - k];
      for (const p of this.arms[k].particles) if (p.bone > 0) arms = Math.max(arms, this.touch(p, other, 1, this.arms[k].place(p)));
    }
    return { upperArm: worst[0], forearm: worst[1], hand: worst[2], arms };
  }

  /** Metres one forearm and hand are inside the body as they are now, over what is allowed. `which`: 0 left, 1 right. */
  inside(which) {
    const arm = this.arms[which];
    arm.read();
    let worst = 0;
    for (const p of arm.particles) {
      if (p.bone === 0) continue;
      arm.place(p);
      for (const o of this.outlines) worst = Math.max(worst, this.depthIn(o, p.now, p.radius) - p.soft);
    }
    return worst;
  }

  /**
   * How much the elbow has to turn around the line from the shoulder to the wrist for the forearm to leave the body, in radians.
   * The hand stays where it is.
   * @param {number} now the turn it already has
   * @param {number} [low] how much a raised elbow is avoided, in metres of depth per metre
   */
  swing(which, now, low = 0) {
    const arm = this.arms[which];
    arm.read();
    const [s, e, h] = arm.nodes;
    const elbow = e.clone();
    const line = h.clone().sub(s);
    const { scale } = this;
    if (line.lengthSq() < 1e-9) return 0;
    line.normalize();
    let best = 0;
    let least = Infinity;
    for (let k = -8; k <= 8; k++) {
      const angle = k * 0.2;
      e.copy(elbow).sub(s).applyAxisAngle(line, angle).add(s);
      let worst = 0;
      for (const p of arm.particles) {
        arm.place(p);
        for (const o of this.outlines) worst = Math.max(worst, this.depthIn(o, p.now, p.radius) - p.soft - (p.bone ? 0 : 0.03 * scale));
      }
      // As little as possible, without wandering between two equal ways, and never with the elbow over the shoulder.
      const cost = worst + scale * (0.006 * Math.abs(angle) + 0.006 * Math.abs(angle - now)) + 0.5 * Math.max(0, e.y - s.y) + low * Math.max(0, e.y - Math.max(elbow.y, s.y - 0.2 * scale));
      if (cost < least) {
        least = cost;
        best = angle;
      }
    }
    e.copy(elbow);
    return best;
  }

  /** Metres of a ball of `radius` at `point` that are inside `o`. Leaves the place in `here`. */
  depthIn(o, point, radius) {
    o.locate(point, here);
    // Past the end of a bone, the next one takes over.
    if (here.height < o.low || here.height > o.high || here.distance * o.scale > o.widest * o.scale + radius) return 0;
    return (o.at(here.height, here.angle) - here.distance) * o.scale + radius;
  }

  /**
   * @param {number} dt seconds
   * @param {number} iterations rounds of push and length
   * @param {number} slide how fast a hand may go around the body when the animation takes it through, in radians per second
   * @param {number} calm from 0 to 1, whether nobody around is moving, and `stir`, metres per second of what is slow
   */
  solve(dt, iterations = 10, slide = 9, calm = 0, stir = 0) {
    this.depth = 0;
    for (const o of this.outlines) o.refresh();
    for (const arm of this.arms) arm.read();
    let touching = false;
    this.inverse.copy(this.hips.matrixWorld);
    for (const arm of this.arms) {
      arm.moved = 0;
      for (let i = 1; i < 4; i++) arm.moved = Math.max(arm.moved, w.copy(arm.was[i]).applyMatrix4(this.inverse).distanceTo(arm.start[i]));
      arm.calm = calm > 0 && this.needed(arm) ? calm : 0;
      // Which side each particle was on. The body may have walked since the last frame, so the memory is kept in hip space.
      for (const p of arm.particles) {
        arm.place(p);
        p.guide = null;
        if (!p.known) continue;
        w.copy(p.last).applyMatrix4(this.inverse);
        for (const o of this.outlines) {
          o.locate(w, before);
          if (before.height < o.low || before.height > o.high) continue;
          o.locate(p.now, here);
          if (here.height < o.low || here.height > o.high) continue;
          let turn = here.angle - before.angle;
          turn = Math.atan2(Math.sin(turn), Math.cos(turn));
          if (Math.abs(turn) < 1.2 || !this.crosses(o, w, p)) continue;
          // The animation went through. Go around instead, by the shorter way.
          // The limit is the speed over the skin of a chest: around a head, which is thinner, the same speed is a bigger angle.
          const most = slide * dt * Math.max(1, (0.2 * this.scale) / (o.at(before.height, before.angle) * o.scale + p.radius));
          p.guide = { o, angle: before.angle + clamp(turn, -most, most) };
          break;
        }
      }
    }
    // Start from what was corrected in the last frame, fading. The arm leaves the body at once and comes back to the animation gently.
    const fade = Math.exp(-dt * 12);
    for (const arm of this.arms) {
      if (arm.carry.every((c) => c.lengthSq() < 1e-8 * this.scale ** 2)) continue;
      touching = true;
      const keep = fade + (1 - fade) * arm.calm;
      for (let i = 1; i < 4; i++) arm.nodes[i].add(turned(v.copy(arm.carry[i]), this.inverse).multiplyScalar(keep));
    }
    if (this.push(iterations)) touching = true;
    // The way around was closed by another part of the body: forget it and leave by the nearest side.
    for (const arm of this.arms) {
      if (!arm.particles.some((p) => p.guide) || this.stuck(arm) < 0.02 * this.scale) continue;
      for (const p of arm.particles) p.guide = null;
      arm.nodes.forEach((x, k) => x.copy(arm.start[k]));
      this.push(iterations);
    }
    if (touching) {
      // A sudden hit does not throw the arm: the correction grows at the speed of a quick hand, and the rest comes in the next frames.
      const quick = PUSH_SPEED * this.scale * dt;
      for (const arm of this.arms) {
        // And when nobody moves, what goes on changing dies out: see `Body._applyContact`.
        const most = Math.min(quick, quick * (1 - 0.99 * arm.calm) + stir * dt + 0.8 * arm.moved);
        const keep = fade + (1 - fade) * arm.calm;
        // Nothing before the first frame to be continuous with.
        for (let i = 1; i < 4 && arm.particles[0].known; i++) {
          turned(w.copy(arm.carry[i]), this.inverse).multiplyScalar(keep);
          v.subVectors(arm.nodes[i], arm.start[i]).sub(w);
          if (v.lengthSq() > most * most) arm.nodes[i].copy(arm.start[i]).add(w).add(v.setLength(most));
        }
        arm.apply();
      }
    }
    this.inverse.invert();
    for (const arm of this.arms) {
      arm.nodes.forEach((x, i) => {
        turned(arm.carry[i].subVectors(x, arm.start[i]), this.inverse);
        arm.was[i].copy(arm.start[i]).applyMatrix4(this.inverse);
      });
      for (const p of arm.particles) {
        p.last.copy(arm.place(p)).applyMatrix4(this.inverse);
        p.known = true;
      }
    }
    return touching;
  }

  /** Whether an arm would be inside the body, or the other arm, if nothing was done. */
  needed(arm) {
    const other = this.arms[1 - this.arms.indexOf(arm)];
    for (const p of arm.particles) {
      arm.place(p);
      for (const o of this.outlines) if (this.depthIn(o, p.now, p.radius) > p.soft) return true;
      if (p.bone > 0 && this.touch(p, other, 1, p.now) > 0) return true;
      if (p.bone > 0 && this.touch(p, other, 2, p.now) > 0) return true;
    }
    return false;
  }

  /** Rounds of push and length. */
  push(iterations) {
    let touched = false;
    for (let round = 0; round < iterations; round++) {
      let any = false;
      for (let k = 0; k < 2; k++) {
        const arm = this.arms[k];
        for (const p of arm.particles) {
          arm.place(p);
          if (p.guide) {
            const { o, angle } = p.guide;
            o.locate(p.now, here);
            const surface = (o.at(here.height, angle) * o.scale + p.radius) * 1.002;
            // From the place it is in to the surface on the side it came from.
            o.outward(angle, n);
            w.copy(n).multiplyScalar(surface);
            o.outward(here.angle, v);
            w.addScaledVector(v, -here.distance * o.scale);
            const far = w.length();
            if (far > 1e-6) arm.push(p, w.multiplyScalar(1 / far), far);
            any = true;
            arm.place(p);
          }
          for (const o of this.outlines) {
            if (p.guide?.o === o) continue;
            const depth = this.depthIn(o, p.now, p.radius);
            if (round === 0) this.depth = Math.max(this.depth, depth);
            if (depth <= p.soft) continue;
            any = true;
            arm.push(p, o.outward(here.angle, n), depth - p.soft);
            arm.place(p);
          }
          if (this.apart(arm, p, this.arms[1 - k])) any = true;
        }
      }
      if (!any) break;
      touched = true;
      for (const arm of this.arms) arm.keepLengths();
    }
    return touched;
  }

  /** Deepest forearm or hand particle after solving. */
  stuck(arm) {
    let worst = 0;
    for (const p of arm.particles) if (p.bone > 0) for (const o of this.outlines) worst = Math.max(worst, this.depthIn(o, arm.place(p), p.radius));
    return worst;
  }

  /** Whether the straight way from where the particle was to where the animation wants it goes through the body. */
  crosses(o, from, p) {
    for (let i = 1; i < 6; i++) {
      v.lerpVectors(from, p.now, i / 6);
      w1.copy(v);
      o.locate(w1, here);
      if (here.height >= o.low && here.height <= o.high && here.distance < o.at(here.height, here.angle) * 0.72) return true;
    }
    return false;
  }

  /** Metres of `p` inside the bone `bone` of the other arm. */
  touch(p, other, bone, point) {
    const a = other.nodes[bone];
    v.subVectors(other.nodes[bone + 1], a);
    const t = clamp(w.subVectors(point, a).dot(v) / (v.lengthSq() || 1), 0, 1);
    return p.radius + other.particles[4].radius - w.addScaledVector(v, -t).length();
  }

  /** Arms against each other. Hands are left alone, because people do put them together, unless `hands` is on. */
  apart(arm, p, other) {
    let any = false;
    for (const bone of [1, 2]) {
      if (p.bone === 0 && bone !== 1) continue;
      if (p.bone === 2 && bone === 2 && !this.hands) continue;
      const a = other.nodes[bone];
      const b = other.nodes[bone + 1];
      v.subVectors(b, a);
      const t = clamp(w.subVectors(p.now, a).dot(v) / (v.lengthSq() || 1), 0, 1);
      // Near the wrist the other hand begins, and hands may touch.
      if (p.bone === 2 && t > 0.8 && !this.hands) continue;
      w.addScaledVector(v, -t);
      const distance = w.length();
      const touch = p.radius + (bone === 1 ? other.particles[4].radius : 0.016 * this.scale) - 0.004 * this.scale;
      if (distance >= touch || distance < 1e-6) continue;
      any = true;
      n.copy(w).multiplyScalar(1 / distance);
      arm.push(p, n, (touch - distance) * 0.5);
      other.nodes[bone].addScaledVector(n, -(touch - distance) * 0.5 * (1 - t));
      other.nodes[bone + 1].addScaledVector(n, -(touch - distance) * 0.5 * t);
      arm.place(p);
    }
    return any;
  }
}
const w1 = new Vector3();
