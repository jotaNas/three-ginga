import { Vector3 } from 'three';

const PARTS = ['getX', 'getY', 'getZ', 'getW'];
/** One of the four numbers of an attribute. `getComponent` only exists from three r155 on. */
export const nth = (attribute, i, k) => attribute[PARTS[k]](i);

/**
 * Bone names tried for each role, already normalised: lower case, no separators, no rig prefix.
 * Covers Mixamo, Ready Player Me, Unreal, VRM and Blender's Rigify.
 */
const ROLES = {
  // Rigify calls the whole column "spine", from the hips (spine) to the head (spine.006).
  hips: ['hips', 'pelvis', 'hip', 'spine'],
  chest: ['spine2', 'upperchest', 'chest', 'spine003', 'spine03', 'spine3', 'spine1', 'spine02', 'spine', 'torso', 'torso1'],
  neck: ['neck', 'neck01', 'neck1', 'spine004'],
  head: ['head', 'spine006'],
  UpperArm: ['#arm', '#upperarm'],
  LowerArm: ['#forearm', '#lowerarm'],
  Hand: ['#hand', '#wrist', '#palm'],
  UpperLeg: ['#upleg', '#thigh', '#upperleg'],
  LowerLeg: ['#leg', '#calf', '#lowerleg', '#shin'],
  Foot: ['#foot', '#ankle'],
};
const FINGER = ['#handmiddle2', '#middle02', '#middleintermediate', '#middle2', '#fmiddle02'];
const SIDES = ['left', 'right'];
const REQUIRED = ['hips', 'chest', 'head', ...SIDES.flatMap((s) => ['UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot'].map((p) => s + p))];

const hangs = (bone, from) => {
  for (let o = bone.parent; o; o = o.parent) if (o === from) return true;
  return false;
};

/**
 * Tells the bones of somebody standing by where they are: two chains that go down to the floor, one that goes up, and two that leave it to the sides.
 * @returns {Object<string, import('three').Object3D>|null} null when it does not look like a person
 */
function bonesByShape(root) {
  root.updateWorldMatrix(true, true);
  const at = new Map();
  root.traverse((o) => o.isBone && at.set(o, new Vector3().setFromMatrixPosition(o.matrixWorld)));
  if (at.size < 15) return null;
  const kids = (b) => b.children.filter((c) => at.has(c));
  /** The chain from `b` to the end of its branch that scores the most. */
  const chain = (b, score) => {
    let best = [b];
    for (const c of kids(b)) {
      const down = [b, ...chain(c, score)];
      if (best.length === 1 || score(at.get(down.at(-1))) > score(at.get(best.at(-1)))) best = down;
    }
    return best;
  };
  const ys = [...at.values()].map((p) => p.y);
  const floor = Math.min(...ys);
  const height = Math.max(...ys) - floor;
  /** The three bones of a limb: the ends of its two longest bones in a row. */
  const three = (line) => {
    let best = null;
    let most = 0;
    for (let i = 0; i + 2 < line.length; i++) {
      const [p, q, r] = [at.get(line[i]), at.get(line[i + 1]), at.get(line[i + 2])];
      const long = Math.min(p.distanceTo(q), q.distanceTo(r) * 1.3);
      if (long > most) {
        most = long;
        best = line.slice(i, i + 3);
      }
    }
    return best;
  };
  // The character's left, for a model that looks along +Z, as glTF asks for. The toes know better, when there are any.
  const left = new Vector3(1, 0, 0).transformDirection(root.matrixWorld);
  const pair = (from, lines) => {
    const across = (l) => at.get(l[2]).clone().sub(at.get(from)).dot(left);
    const sorted = lines.filter(Boolean).sort((p, q) => across(q) - across(p));
    return sorted.length >= 2 && across(sorted[0]) > 0 && across(sorted.at(-1)) < 0 ? [sorted[0], sorted.at(-1)] : null;
  };
  const low = (p) => -p.y;
  const reaches = (c) => at.get(chain(c, low).at(-1)).y - floor < 0.12 * height;
  const hips = [...at.keys()].filter((b) => kids(b).filter(reaches).length >= 2 && at.get(b).y - floor > 0.3 * height).at(-1);
  if (!hips) return null;
  const legs = pair(hips, kids(hips).filter(reaches).map((c) => three(chain(c, low))));
  const up = chain(hips, (p) => p.y);
  if (!legs || up.length < 4) return null;
  const ahead = new Vector3();
  for (const [, , foot] of legs) for (const toe of kids(foot)) ahead.add(at.get(toe)).sub(at.get(foot));
  ahead.y = 0;
  if (ahead.length() > 0.02 * height && left.dot(new Vector3(0, 1, 0).cross(ahead)) < 0) {
    left.negate();
    legs.reverse();
  }
  const middle = at.get(hips);
  const aside = (p) => Math.hypot(p.x - middle.x, p.z - middle.z) + 0.3 * Math.abs(p.y - middle.y);
  // Hair and clothes may have chains to the sides as well. The arms are the longest.
  let best = null;
  let longest = 0.2 * height;
  for (let i = up.length - 2; i > 0; i--) {
    const sides = kids(up[i]).filter((c) => c !== up[i + 1]);
    if (sides.length < 2) continue;
    const arms = pair(up[i], sides.map((c) => {
      const line = chain(c, aside);
      const hand = line.findLastIndex((b, k) => k > 1 && kids(b).length > 2);
      return hand > 1 ? line.slice(hand - 2, hand + 1) : three(line);
    }));
    const length = arms ? Math.min(...arms.map(([p, q, r]) => at.get(p).distanceTo(at.get(q)) + at.get(q).distanceTo(at.get(r)))) : 0;
    if (length <= longest) continue;
    longest = length;
    const over = up.slice(i + 1);
    // Up there, what follows the head is an end, or hair: it is the joint that has the most above it.
    const head = over.length < 3 ? over.at(-1) : over.slice(1).reduce((p, q) => (at.get(over.at(-1)).y - at.get(q).y > 0.06 * height ? q : p), over[1]);
    const found = { hips, chest: up[i], neck: over[0], head };
    SIDES.forEach((side, k) => {
      ['UpperArm', 'LowerArm', 'Hand'].forEach((part, n) => (found[side + part] = arms[k][n]));
      ['UpperLeg', 'LowerLeg', 'Foot'].forEach((part, n) => (found[side + part] = legs[k][n]));
    });
    best = found;
  }
  return best;
}

/** "mixamorig:LeftForeArm", "forearm_l", "J_Bip_L_LowerArm" and "forearm.L" all become "leftforearm" / "leftlowerarm". */
export function normaliseBoneName(name) {
  let s = name.replace(/^mixamorig\d*[:_]?/i, '').replace(/^(J_Bip_|DEF-|ORG-|Bip\d*[ _])/i, '');
  let side = '';
  const take = (re, value) => {
    if (!side && re.test(s)) {
      side = value;
      s = s.replace(re, '');
    }
  };
  take(/^left(?=[A-Z_ .-])|^Left/, 'left');
  take(/^right(?=[A-Z_ .-])|^Right/, 'right');
  take(/^L[_. ](?=\w)|[_. -]l(eft)?$/i, 'left');
  take(/^R[_. ](?=\w)|[_. -]r(ight)?$/i, 'right');
  take(/(?<=[a-z0-9])L$/, 'left');
  take(/(?<=[a-z0-9])R$/, 'right');
  s = s.replace(/^C_/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  return side + s;
}

/**
 * Finds the bones of a humanoid under `root`.
 * @param {import('three').Object3D} root
 * @param {Object<string, import('three').Object3D|string>} [overrides] role -> bone, or bone name, for rigs the names cannot tell
 */
export function findBones(root, overrides = {}) {
  const byName = new Map();
  const byExact = new Map();
  root.traverse((o) => {
    if (!o.name) return;
    byExact.set(o.name, o);
    const n = normaliseBoneName(o.name);
    // A mesh may be called "Hand.L" too. The bone wins.
    if (!byName.has(n) || (o.isBone && !byName.get(n).isBone)) byName.set(n, o);
  });
  const pick = (names, side = '') => {
    const hits = names.map((n) => byName.get(n.replace('#', side))).filter(Boolean);
    return hits.find((b) => b.isBone) ?? hits[0] ?? null;
  };
  const bones = { hips: pick(ROLES.hips), chest: pick(ROLES.chest), neck: pick(ROLES.neck), head: pick(ROLES.head) };
  for (const side of SIDES) {
    for (const part of ['UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot']) bones[side + part] = pick(ROLES[part], side);
    bones[side + 'Finger'] = pick(FINGER, side);
  }
  // Names in another language, or none at all: go by the shape of the skeleton.
  if (REQUIRED.filter((k) => !bones[k] && !overrides[k]).length > 5) {
    const shape = bonesByShape(root);
    if (shape) Object.assign(bones, shape);
  }
  for (const [role, value] of Object.entries(overrides)) {
    const bone = typeof value === 'string' ? byExact.get(value) : value;
    if (!bone) throw new Error(`three-ginga: bone "${value}" given for "${role}" was not found`);
    bones[role] = bone;
  }
  const missing = REQUIRED.filter((k) => !bones[k]);
  if (missing.length) {
    if (missing.includes('leftUpperLeg') && missing.includes('rightUpperLeg') && bones.head && (bones.leftUpperArm || bones.rightUpperArm)) {
      throw new Error('three-ginga: could not find any leg. Only whole bodies are supported. If it has legs, pass their bones by hand in { bones }');
    }
    throw new Error(
      `three-ginga: could not find ${missing.join(', ')}. Pass them by hand, for example add(model, { bones: { ${missing[0]}: 'YourBoneName' } })`,
    );
  }
  for (const side of SIDES) {
    for (const [above, below] of [['UpperArm', 'LowerArm'], ['LowerArm', 'Hand'], ['UpperLeg', 'LowerLeg'], ['LowerLeg', 'Foot']]) {
      if (!hangs(bones[side + below], bones[side + above])) {
        throw new Error(
          `three-ginga: "${bones[side + below].name}" (${side + below}) does not hang from "${bones[side + above].name}" (${side + above}), so bending the limb would leave it behind. This is a control rig: export only the deform bones`,
        );
      }
    }
  }
  bones.neck ??= bones.head;
  return bones;
}

const a = new Vector3();
const b = new Vector3();
const between = (p, q) => a.setFromMatrixPosition(p.matrixWorld).distanceTo(b.setFromMatrixPosition(q.matrixWorld));

/** From the hip to the ankle along the bones, in the world. No pose changes it, and any scale does, wherever it was put. */
export const measureLeg = (bones) => between(bones.leftUpperLeg, bones.leftLowerLeg) + between(bones.leftLowerLeg, bones.leftFoot);

/** Body size relative to a 1.75 m adult, measured from hip to ankle and from hip to head, so it does not depend on the pose. */
export function measureScale(bones) {
  const leg = measureLeg(bones);
  const torso = between(bones.hips, bones.chest) + between(bones.chest, bones.neck) + between(bones.neck, bones.head);
  return (leg + torso) / 1.42;
}
