import { Vector3 } from 'three';

/** Capsules of a 1.75 m adult: from, to, radius, how easily the part gives way, and the limb it belongs to. */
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
const normal = new Vector3();
const near = { s: 0, t: 0, distance: 0 };
/** Below this squared length a segment is a point. Small enough for models built in centimetres and shown at 0.01. */
const EPS = 1e-14;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Closest points of two segments. Leaves the vector from the second to the first in `normal`. */
export function closestSegments(p1, q1, p2, q2) {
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

/** What the solver knows about one character. Created by {@link Body}. */
export class ContactState {
  constructor(bones, scale, yields = 1) {
    this.bones = bones;
    this.scale = scale;
    this.capsules = CAPSULES.map(([from, to, radius, give, limb, part]) => ({ from, to, radius: radius * scale, give: give * Math.max(yields, 1e-3), limb, part, a: new Vector3(), b: new Vector3() }));
    this.push = { root: new Vector3(), limbs: [0, 1, 2, 3].map(() => new Vector3()) };
    this.total = { root: new Vector3(), limbs: [0, 1, 2, 3].map(() => new Vector3()) };
    this.shown = { root: new Vector3(), limbs: [0, 1, 2, 3].map(() => new Vector3()) };
    this.centre = new Vector3();
    /** For each arm, the character whose hand it is holding, or null. */
    this.held = [null, null];
  }

  read() {
    for (const c of this.capsules) {
      c.a.setFromMatrixPosition(this.bones[c.from].matrixWorld);
      const to = this.bones[c.to];
      if (to) c.b.setFromMatrixPosition(to.matrixWorld);
      else if (c.to === 'crown') {
        // No bone at the top of the head: follow the line of the neck.
        c.b.setFromMatrixPosition(this.bones.chest.matrixWorld);
        c.b.subVectors(c.a, c.b).setLength(0.09 * this.scale).add(c.a);
      } else {
        // No finger bones: extend the forearm by half a hand.
        c.b.setFromMatrixPosition(this.bones[c.from.replace('Hand', 'LowerArm')].matrixWorld);
        c.b.subVectors(c.a, c.b).setLength(0.09 * this.scale).add(c.a);
      }
    }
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
  receive(capsule, along, depth, sign) {
    const { root, limbs } = this.push;
    if (capsule.part === 'core' || capsule.part === 'upper') {
      const flat = Math.hypot(normal.x, normal.z) || 1;
      addOnce(root, (normal.x / flat) * sign, 0, (normal.z / flat) * sign, depth);
      if (capsule.part === 'core') return;
      depth *= 0.6;
    }
    // Near the elbow or the knee, the end of the limb has to travel further to clear the same depth.
    const lever = capsule.part === 'end' ? 1 : 1 / Math.max(0.35, along);
    addOnce(limbs[capsule.limb], normal.x * sign, normal.y * sign * (capsule.limb > 1 ? 0.5 : 1), normal.z * sign, depth * lever);
  }

  /**
   * Starts from the correction that is already there, fading. Measuring the bare animation and letting the old correction leave on its own
   * pushes an arm into whoever arrived in the meantime.
   */
  carry(keep) {
    this.push.root.copy(this.shown.root).multiplyScalar(keep);
    this.push.limbs.forEach((l, i) => l.copy(this.shown.limbs[i]).multiplyScalar(keep));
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
      if (c.limb === null) continue;
      const l = limbs[c.limb];
      c.a.addScaledVector(l, c.part === 'end' ? 1 : c.part === 'lower' ? 0.45 : 0);
      c.b.addScaledVector(l, c.part === 'upper' ? 0.45 : 1);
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

/** Decides how far each character has to move so that nobody is inside anybody. Changes `state.total`, touches no bone. */
export function resolveContacts(states, { iterations = 3, margin = 0.01, release = 9 } = {}, dt = 0) {
  const pairs = [];
  for (const s of states) s.read();
  for (let i = 0; i < states.length; i++) {
    for (let j = i + 1; j < states.length; j++) {
      const A = states[i];
      const B = states[j];
      const reach = 1.05 * (A.scale + B.scale);
      if ((A.centre.x - B.centre.x) ** 2 + (A.centre.z - B.centre.z) ** 2 < reach * reach && Math.abs(A.centre.y - B.centre.y) < 2 * reach) pairs.push([A, B]);
    }
  }
  if (dt > 0) for (const s of states) s.carry(Math.exp(-dt * release));
  let contacts = 0;
  for (let round = 0; round < iterations && pairs.length; round++) {
    let any = false;
    for (const [A, B] of pairs) {
      for (const p of A.capsules) {
        for (const q of B.capsules) {
          if (holding(A, p, B, q)) continue;
          const touch = p.radius + q.radius + (margin * (A.scale + B.scale)) / 2;
          if (Math.min(p.a.y, p.b.y) - Math.max(q.a.y, q.b.y) > touch || Math.min(q.a.y, q.b.y) - Math.max(p.a.y, p.b.y) > touch) continue;
          const { s, t, distance } = closestSegments(p.a, p.b, q.a, q.b);
          if (distance >= touch) continue;
          any = true;
          if (round === 0) contacts++;
          if (distance < 1e-3 * A.scale) {
            // Exactly on top of each other: any direction will do, as long as it is always the same one.
            normal.set(A.centre.x - B.centre.x, 0, A.centre.z - B.centre.z);
            if (normal.length() < 1e-4 * A.scale) normal.set(1, 0, 0);
          }
          normal.normalize();
          const share = p.give / (p.give + q.give);
          const depth = touch - distance;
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
  for (const p of a.capsules) for (const q of b.capsules) if (!holding(a, p, b, q)) worst = Math.max(worst, p.radius + q.radius - closestSegments(p.a, p.b, q.a, q.b).distance);
  return worst;
}
