import { Quaternion, Vector3 } from 'three';
import { rotateWorld } from './ik.js';

/** Bone whose direction each entry sets, and the bone it points to. From the trunk to the tips, because each one carries the next. */
const AIMS = [
  ['chest', 'hips', 'neck'],
  ['head', 'neck', 'head'],
  ...['left', 'right'].flatMap((s) => [
    [`${s}UpperArm`, `${s}UpperArm`, `${s}LowerArm`],
    [`${s}LowerArm`, `${s}LowerArm`, `${s}Hand`],
    [`${s}Hand`, `${s}Hand`, `${s}Finger`],
    [`${s}UpperLeg`, `${s}UpperLeg`, `${s}LowerLeg`],
    [`${s}LowerLeg`, `${s}LowerLeg`, `${s}Foot`],
  ]),
];
const from = new Vector3();
const want = new Vector3();
const tip = new Vector3();
const turn = new Quaternion();
const facing = new Quaternion();
const q = new Quaternion();
const identity = new Quaternion();
const up = new Vector3(0, 1, 0);

const NUMBERS = ['turn', 'twist', 'lift', 'air'];
const NAMES = new Set(AIMS.map(([name]) => name));
const other = (name) => (name.startsWith('left') ? `right${name.slice(4)}` : name.startsWith('right') ? `left${name.slice(5)}` : name);

/**
 * Value of a track at time `t`. The curve passes through every key and never goes past them, so a hold stays still
 * and an arm does not swing further than what was drawn (monotone cubic, Fritsch and Carlson).
 * @param {[number, ...any][]} keys ordered by time
 * @param {number} t
 * @param {(key: any[]) => number} read
 */
export function sampleKeys(keys, t, read = (k) => k[1]) {
  const n = keys.length;
  if (t <= keys[0][0]) return read(keys[0]);
  if (t >= keys[n - 1][0]) return read(keys[n - 1]);
  let i = 1;
  while (keys[i][0] < t) i++;
  const slope = (a) => (read(keys[a + 1]) - read(keys[a])) / (keys[a + 1][0] - keys[a][0]);
  const tangent = (a) => {
    if (a === 0 || a === n - 1) return 0;
    const l = slope(a - 1);
    const r = slope(a);
    return l * r <= 0 ? 0 : (2 * l * r) / (l + r);
  };
  const h = keys[i][0] - keys[i - 1][0];
  const s = (t - keys[i - 1][0]) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * read(keys[i - 1]) + (s3 - 2 * s2 + s) * h * tangent(i - 1) + (3 * s2 - 2 * s3) * read(keys[i]) + (s3 - s2) * h * tangent(i)
  );
}

const ready = new WeakMap();
/**
 * Two directions far apart are joined by the arc between them. Going straight would pass near the centre, where a small step is a huge turn.
 * The extra keys are kept aside: the move itself is not changed.
 */
function alongArc(keys) {
  let out = ready.get(keys);
  if (out && out.of === keys.length) return out.keys;
  out = [];
  keys.forEach((key, i) => {
    if (i) {
      const [t0, a] = keys[i - 1];
      const u = from.fromArray(a).normalize();
      const v = tip.fromArray(key[1]).normalize();
      const pieces = Math.ceil(u.angleTo(v) / 0.6);
      const q1 = new Quaternion().setFromUnitVectors(u, v);
      for (let k = 1; k < pieces; k++) out.push([t0 + ((key[0] - t0) * k) / pieces, u.clone().applyQuaternion(new Quaternion().slerp(q1, k / pieces)).toArray()]);
    }
    out.push([key[0], from.fromArray(key[1]).normalize().toArray()]);
  });
  ready.set(keys, { of: keys.length, keys: out });
  return out;
}

/** Checks a move once, so that a typing mistake shows up here and not as a strange pose. Returns the same object. */
export function checkMove(move) {
  if (!(move?.duration > 0)) throw new Error('three-ginga: a move needs a duration in seconds');
  for (const [name, keys] of Object.entries(move.tracks ?? {})) {
    const size = NUMBERS.includes(name) ? 1 : 3;
    if (size === 3 && !NAMES.has(name)) throw new Error(`three-ginga: unknown track "${name}". Use ${[...NUMBERS, ...NAMES].join(', ')}`);
    if (!Array.isArray(keys) || !keys.length) throw new Error(`three-ginga: track "${name}" has no keys`);
    keys.forEach((k, i) => {
      const v = size === 1 ? [k[1]] : k[1];
      if (!Number.isFinite(k[0]) || v?.length !== size || !v.every(Number.isFinite)) throw new Error(`three-ginga: key ${i} of "${name}" should be ${size === 1 ? '[time, number]' : '[time, [out, up, forward]]'}`);
      if (size === 3 && Math.hypot(...v) < 1e-6) throw new Error(`three-ginga: key ${i} of "${name}" has no direction`);
      if (i && k[0] <= keys[i - 1][0]) throw new Error(`three-ginga: the times of "${name}" must go up`);
    });
  }
  return move;
}

/** First bone of the spine above the hips: bending there keeps the legs still. */
function trunk({ hips, chest }) {
  let bone = chest;
  while (bone.parent && bone.parent !== hips) bone = bone.parent;
  return bone.parent ? bone : chest;
}


/** Which way the character looks inside its own model, to the nearest quarter turn. Most look at +Z, but not all. */
export function findHeading(model, bones) {
  from.setFromMatrixPosition(bones.leftUpperLeg.matrixWorld);
  tip.setFromMatrixPosition(bones.rightUpperLeg.matrixWorld);
  from.sub(tip).applyQuaternion(model.getWorldQuaternion(q).invert());
  const quarter = Math.PI / 2;
  return new Quaternion().setFromAxisAngle(up, Math.round(Math.atan2(-from.z, from.x) / quarter) * quarter);
}

/** How high the lowest ankle is over the origin of the model when it stands. */
export function findFootHeight(model, { leftFoot, rightFoot }) {
  const y = (o) => from.setFromMatrixPosition(o.matrixWorld).y;
  return Math.min(y(leftFoot), y(rightFoot)) - y(model);
}

/**
 * Puts a body in the pose a move has at time `t`. Directions are read in the frame of the character after its own turn:
 * out (away from the middle, on the side of the limb), up and forward. The trunk and the head use the character's left as out.
 */
export function applyMove(body, move, t, weight = 1, mirror = false) {
  const { bones, model } = body;
  const { tracks } = move;
  if (weight <= 0) return;
  model.getWorldQuaternion(facing).multiply(body.heading);
  if (tracks.turn) {
    const angle = (sampleKeys(tracks.turn, t) * Math.PI) / 180;
    // Weighted by the angle, not by the shortest way: a full spin must not unwind.
    turn.setFromAxisAngle(up, angle * weight * (mirror ? -1 : 1));
    q.copy(facing).multiply(turn).multiply(turn.copy(facing).invert());
    rotateWorld(bones.hips, q);
    turn.setFromAxisAngle(up, angle * weight * (mirror ? -1 : 1));
    facing.multiply(turn);
  }
  if (tracks.lift) {
    const { hips } = bones;
    hips.parent.updateWorldMatrix(true, false);
    tip.setFromMatrixPosition(hips.matrixWorld);
    tip.y += sampleKeys(tracks.lift, t) * body.scale * weight;
    hips.position.copy(hips.parent.worldToLocal(tip));
    hips.updateWorldMatrix(false, true);
  }
  const spine = trunk(bones);
  if (tracks.twist) {
    const angle = (sampleKeys(tracks.twist, t) * Math.PI) / 180;
    turn.setFromAxisAngle(up, angle * weight * (mirror ? -1 : 1));
    q.copy(facing).multiply(turn).multiply(turn.copy(facing).invert());
    rotateWorld(spine, q);
  }
  for (const [name, a, b] of AIMS) {
    const base = name === 'chest' ? spine : bones[a];
    const drawn = tracks[mirror ? other(name) : name];
    if (!drawn || !bones[b] || base === bones[b]) continue;
    const keys = alongArc(drawn);
    for (let i = 0; i < 3; i++) want.setComponent(i, sampleKeys(keys, t, (k) => k[1][i]));
    if (want.lengthSq() < 1e-8) continue;
    if (name.startsWith('right') || (mirror && !name.startsWith('left'))) want.x *= -1;
    want.normalize().applyQuaternion(facing);
    from.setFromMatrixPosition(base.matrixWorld);
    tip.setFromMatrixPosition(bones[b].matrixWorld).sub(from).normalize();
    q.setFromUnitVectors(tip, want);
    if (weight < 1) q.slerp(identity, 1 - weight);
    rotateWorld(base, q);
  }
  if (tracks.air) {
    // The lowest foot decides the height, so legs of any length stay on the floor.
    const { hips, leftFoot, rightFoot } = bones;
    const low = Math.min(from.setFromMatrixPosition(leftFoot.matrixWorld).y, tip.setFromMatrixPosition(rightFoot.matrixWorld).y);
    const floor = from.setFromMatrixPosition(model.matrixWorld).y + body.footHeight;
    tip.setFromMatrixPosition(hips.matrixWorld);
    tip.y += (floor + sampleKeys(tracks.air, t) * body.scale - low) * weight;
    hips.position.copy(hips.parent.worldToLocal(tip));
    hips.updateWorldMatrix(false, true);
  }
}
