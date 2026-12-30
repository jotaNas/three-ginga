import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnimationClip, AnimationMixer, Bone, BufferGeometry, CylinderGeometry, Float32BufferAttribute, Mesh, Object3D, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh, SphereGeometry, Uint16BufferAttribute, Vector3 } from 'three';
import { Ginga, closestSegments, findBones, normaliseBoneName, sampleKeys, solveTwoBone } from '../src/index.js';
import { mannequin, worldOf } from './mannequin.mjs';

const DT = 1 / 60;
const run = (g, frames, before) => {
  for (let i = 0; i < frames; i++) {
    before?.(i);
    g.update(DT);
  }
};

test('closest points of two segments', () => {
  const v = (...a) => new Vector3(...a);
  assert.equal(closestSegments(v(0, 0, 0), v(2, 0, 0), v(1, 1, -1), v(1, 1, 1)).distance, 1);
  assert.equal(closestSegments(v(0, 0, 0), v(1, 0, 0), v(3, 0, 0), v(4, 0, 0)).distance, 2);
  assert.equal(closestSegments(v(0, 0, 0), v(0, 0, 0), v(0, 3, 4), v(0, 3, 4)).distance, 5);
  assert.equal(closestSegments(v(0, 0, 0), v(1, 0, 0), v(0, 2, 0), v(1, 2, 0)).distance, 2);
});

test('bone names of the common rigs', () => {
  assert.equal(normaliseBoneName('mixamorig:LeftForeArm'), 'leftforearm');
  assert.equal(normaliseBoneName('mixamorig9RightUpLeg'), 'rightupleg');
  assert.equal(normaliseBoneName('lowerarm_l'), 'leftlowerarm');
  assert.equal(normaliseBoneName('J_Bip_L_LowerArm'), 'leftlowerarm');
  assert.equal(normaliseBoneName('J_Bip_C_Hips'), 'hips');
  assert.equal(normaliseBoneName('forearm.L'), 'leftforearm');
  const unreal = { Hips: 'pelvis', Spine: 'spine_01', Spine2: 'spine_03', Neck: 'neck_01', Head: 'head', Arm: 'upperarm', ForeArm: 'lowerarm', Hand: 'hand', HandMiddle2: 'middle_02', UpLeg: 'thigh', Leg: 'calf', Foot: 'foot', Shoulder: 'clavicle' };
  const rename = (n) => {
    const m = /^(Left|Right)(.+)$/.exec(n);
    return m ? `${unreal[m[2]]}_${m[1][0].toLowerCase()}` : unreal[n];
  };
  const bones = findBones(mannequin(rename));
  assert.equal(bones.leftLowerArm.name, 'lowerarm_l');
  assert.equal(bones.rightFoot.name, 'foot_r');
  assert.equal(bones.chest.name, 'spine_03');
});

const renamed = (map, join) =>
  mannequin((n) => {
    const m = /^(Left|Right)(.+)$/.exec(n);
    return m ? join(map[m[2]], m[1][0]) : map[n];
  });

test('VRM, Ready Player Me and Rigify skeletons', () => {
  const vrm = { Hips: 'J_Bip_C_Hips', Spine: 'J_Bip_C_Spine', Spine2: 'J_Bip_C_UpperChest', Neck: 'J_Bip_C_Neck', Head: 'J_Bip_C_Head', Shoulder: 'Shoulder', Arm: 'UpperArm', ForeArm: 'LowerArm', Hand: 'Hand', HandMiddle2: 'Middle2', UpLeg: 'UpperLeg', Leg: 'LowerLeg', Foot: 'Foot' };
  assert.equal(findBones(renamed(vrm, (p, s) => `J_Bip_${s}_${p}`)).rightLowerLeg.name, 'J_Bip_R_LowerLeg');
  assert.equal(findBones(mannequin((n) => n)).leftFinger.name, 'LeftHandMiddle2');
  const rigify = { Hips: 'spine', Spine: 'spine.001', Spine2: 'spine.003', Neck: 'spine.004', Head: 'spine.006', Shoulder: 'shoulder', Arm: 'upper_arm', ForeArm: 'forearm', Hand: 'hand', HandMiddle2: 'f_middle.02', UpLeg: 'thigh', Leg: 'shin', Foot: 'foot' };
  for (const dot of ['.', '']) {
    // The glTF loader drops the dots from the names.
    const map = Object.fromEntries(Object.entries(rigify).map(([k, v]) => [k, `DEF-${v}`.replaceAll('.', dot)]));
    const bones = findBones(renamed(map, (p, s) => `${p}${dot}${s}`));
    assert.deepEqual([bones.hips, bones.chest, bones.head, bones.leftHand].map((b) => b.name.replaceAll('.', '')), ['DEF-spine', 'DEF-spine003', 'DEF-spine006', 'DEF-handL']);
  }
});

test('a missing bone is named in the error, and can be given by hand', () => {
  const odd = () => mannequin((n) => (n === 'LeftForeArm' ? 'Bone_017' : n));
  assert.throws(() => findBones(odd()), /leftLowerArm/);
  assert.equal(findBones(odd(), { leftLowerArm: 'Bone_017' }).leftLowerArm.name, 'Bone_017');
});

test('two people standing in the same place are pulled apart', () => {
  const g = new Ginga();
  const a = g.add(mannequin());
  const b = g.add(mannequin());
  b.model.position.set(0.12, 0, 0.05);
  const before = a.overlap(b);
  run(g, 60);
  assert.ok(before > 0.12, `starts deep inside (${before})`);
  assert.ok(a.overlap(b) < 0.02, `ends apart (${a.overlap(b)})`);
});

test('a hand inside a chest comes out, and the chest barely moves', () => {
  const g = new Ginga({ inertia: false });
  const a = g.add(mannequin());
  const b = g.add(mannequin());
  b.model.position.set(0, 0, 0.55);
  const inside = new Vector3(0.02, 1.3, 0.55);
  const chest = worldOf(b.bones.chest);
  run(g, 60, () => a.reach('leftHand', inside));
  assert.ok(a.overlap(b) < 0.02, `overlap ${a.overlap(b)}`);
  assert.ok(worldOf(b.bones.chest).distanceTo(chest) < 0.06);
});

test('nothing accumulates: apart again, the pose is exactly the original', () => {
  const g = new Ginga();
  const a = g.add(mannequin());
  const b = g.add(mannequin());
  const pose = a.ledger.map((e) => e.bone.quaternion.clone());
  const hips = a.bones.hips.position.clone();
  b.model.position.set(0.15, 0, 0);
  run(g, 600);
  assert.ok(a.bones.hips.position.distanceTo(hips) < 0.21, 'the correction does not grow with time');
  b.model.position.set(5, 0, 0);
  run(g, 240);
  assert.ok(a.bones.hips.position.distanceTo(hips) < 3e-3);
  a.ledger.forEach((e, i) => assert.ok(e.bone.quaternion.angleTo(pose[i]) < 0.01, e.bone.name));
});

test('works on top of AnimationMixer, which skips bones that did not change', () => {
  const g = new Ginga();
  const model = mannequin();
  const a = g.add(model);
  const b = g.add(mannequin());
  b.model.position.set(0.3, 0, 0);
  const still = [0, 0, 0, 1];
  const clip = new AnimationClip('hold', 1, [new QuaternionKeyframeTrack('mixamorigLeftArm.quaternion', [0, 1], [...still, ...still])]);
  const mixer = new AnimationMixer(model);
  mixer.clipAction(clip).play();
  const step = () => mixer.update(DT);
  run(g, 30, step);
  const early = worldOf(a.bones.leftHand);
  run(g, 600, step);
  assert.ok(worldOf(a.bones.leftHand).distanceTo(early) < 0.01);
});

test('reach puts the hand on the point and keeps the way it was facing', () => {
  const g = new Ginga({ inertia: false, contact: false });
  const a = g.add(mannequin());
  const facing = a.bones.rightHand.getWorldQuaternion(new Quaternion());
  const p = new Vector3(-0.25, 1.2, 0.3);
  run(g, 2, () => a.reach('rightHand', p));
  assert.ok(worldOf(a.bones.rightHand).distanceTo(p) < 1e-3);
  assert.ok(a.bones.rightHand.getWorldQuaternion(new Quaternion()).angleTo(facing) < 1e-3);
  g.update(DT);
  assert.ok(worldOf(a.bones.rightHand).distanceTo(p) > 0.1, 'lets go when it is no longer asked');
});

test('a sudden change of pose does not jump, and arrives in a quarter of a second', () => {
  const g = new Ginga({ contact: false });
  const a = g.add(mannequin());
  const arm = a.bones.leftUpperArm;
  run(g, 5);
  const goal = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -1.5);
  const last = arm.quaternion.clone();
  let fastest = 0;
  run(g, 1, () => arm.quaternion.copy(goal));
  assert.ok(arm.quaternion.angleTo(last) < 0.25, 'first frame is a small step');
  for (let i = 0; i < 15; i++) {
    last.copy(arm.quaternion);
    arm.quaternion.copy(goal);
    g.update(DT);
    fastest = Math.max(fastest, arm.quaternion.angleTo(last));
  }
  assert.ok(fastest < 0.7);
  assert.ok(arm.quaternion.angleTo(goal) < 0.15, `still ${arm.quaternion.angleTo(goal)} away`);
});

test('smooth motion passes through inertia without delay', () => {
  const g = new Ginga({ contact: false });
  const a = g.add(mannequin());
  const goal = new Quaternion();
  for (let i = 0; i < 120; i++) {
    goal.setFromAxisAngle(new Vector3(1, 0, 0), Math.sin(i * DT * 6) * 0.5);
    a.bones.leftUpperLeg.quaternion.copy(goal);
    g.update(DT);
    if (i > 20) assert.ok(a.bones.leftUpperLeg.quaternion.angleTo(goal) < 1e-3);
  }
});

test('scaled and rotated models', () => {
  const g = new Ginga();
  const make = (x) => {
    const m = mannequin();
    m.scale.setScalar(0.01);
    m.rotation.y = 1;
    m.position.x = x;
    return g.add(m);
  };
  const a = make(0);
  const b = make(0.0015);
  assert.ok(Math.abs(a.scale - 0.01) < 0.002, `scale ${a.scale}`);
  run(g, 60);
  assert.ok(a.overlap(b) < 0.0004, `overlap ${a.overlap(b)}`);
});

test('a character that does not yield stays put', () => {
  const g = new Ginga();
  const a = g.add(mannequin(), { yields: 0 });
  const b = g.add(mannequin());
  b.model.position.set(0.32, 0, 0);
  const before = worldOf(a.bones.hips);
  run(g, 60);
  assert.ok(worldOf(a.bones.hips).distanceTo(before) < 2e-3);
  assert.ok(a.overlap(b) < 0.03);
});

test('exactly the same place, zero and huge time steps: no NaN', () => {
  const g = new Ginga();
  const a = g.add(mannequin());
  g.add(mannequin());
  for (const dt of [0, DT, 5, DT, 0, DT]) g.update(dt);
  for (const e of a.ledger) for (const n of e.bone.quaternion.toArray()) assert.ok(Number.isFinite(n));
  for (const n of a.bones.hips.position.toArray()) assert.ok(Number.isFinite(n));
});

/** Puts the left hand at `point` by the arm, as an animation would, without caring about the body. */
function handTo(body, point) {
  solveTwoBone(body.bones.leftUpperArm, body.bones.leftLowerArm, body.bones.leftHand, point);
}

test('self-contact: a hand sent into the chest stays on its surface', () => {
  const g = new Ginga({ inertia: false });
  const a = g.add(mannequin());
  const rest = a.ledger.map((e) => e.bone.quaternion.clone());
  for (let i = 0; i < 60; i++) {
    a.ledger.forEach((e, k) => e.bone.quaternion.copy(rest[k]));
    a.model.updateMatrixWorld(true);
    handTo(a, new Vector3(0.02, 1.32, 0.02));
    if (i === 0) assert.ok(a.selfOverlap().hand > 0.05, 'the animation does go in');
    g.update(DT);
    assert.ok(a.selfOverlap().hand < 0.01, `frame ${i}: ${a.selfOverlap().hand}`);
  }
});

test('self-contact: a hand animated straight through the body goes around it', () => {
  const g = new Ginga({ inertia: false });
  const a = g.add(mannequin());
  const rest = a.ledger.map((e) => e.bone.quaternion.clone());
  let last = null;
  let jump = 0;
  let deepest = 0;
  for (let i = 0; i <= 90; i++) {
    a.ledger.forEach((e, k) => e.bone.quaternion.copy(rest[k]));
    a.model.updateMatrixWorld(true);
    // From the front of the belly to the back, in a line that crosses the spine.
    handTo(a, new Vector3(0.08, 1.15, 0.28 - (0.56 * Math.min(i, 60)) / 60));
    g.update(DT);
    deepest = Math.max(deepest, a.selfOverlap().hand);
    const now = worldOf(a.bones.leftHand);
    if (last) jump = Math.max(jump, now.distanceTo(last));
    last = now;
  }
  assert.ok(deepest < 0.015, `deepest ${deepest}`);
  assert.ok(jump < 0.08, `jump ${jump}`);
});

test('self-contact: bones keep their length and a free arm is not touched', () => {
  const g = new Ginga({ inertia: false });
  const a = g.add(mannequin());
  const before = a.ledger.map((e) => e.bone.quaternion.clone());
  run(g, 30);
  a.ledger.forEach((e, i) => assert.ok(e.bone.quaternion.angleTo(before[i]) < 1e-3, e.bone.name));
  handTo(a, new Vector3(0, 1.3, 0));
  g.update(DT);
  const [s, e, h] = ['leftUpperArm', 'leftLowerArm', 'leftHand'].map((n) => worldOf(a.bones[n]));
  assert.ok(Math.abs(s.distanceTo(e) - Math.hypot(0.27, 0.01)) < 1e-6);
  assert.ok(Math.abs(e.distanceTo(h) - Math.hypot(0.25, 0.02)) < 1e-6);
});

test('self-contact can be turned off', () => {
  const g = new Ginga({ inertia: false, self: false });
  const a = g.add(mannequin());
  handTo(a, new Vector3(0.02, 1.32, 0.02));
  g.update(DT);
  assert.ok(a.selfOverlap().hand > 0.05);
});

test('ball: a foot animated into a ball stays on its surface, and the ball does not move', () => {
  const g = new Ginga({ inertia: false, ground: 0 });
  const a = g.add(mannequin());
  const ball = g.addBall(new Object3D(), 0.11);
  const foot = worldOf(a.bones.leftFoot);
  const rest = a.ledger.map((e) => e.bone.quaternion.clone());
  for (let i = 0; i <= 60; i++) {
    a.ledger.forEach((e, k) => e.bone.quaternion.copy(rest[k]));
    a.model.updateMatrixWorld(true);
    ball.object.position.set(foot.x, 0.11, foot.z + 0.4 - i * 0.004);
    if (i === 60) assert.ok(a.ballOverlap(ball) > 0.03, 'the animation does go in');
    g.update(DT);
    assert.ok(a.ballOverlap(ball) < 0.004, `frame ${i}: ${a.ballOverlap(ball)}`);
  }
  ball.object.position.set(5, 0.11, 0);
  run(g, 120);
  assert.ok(worldOf(a.bones.leftFoot).distanceTo(foot) < 2e-3);
});

test('an arm never spins faster than its ceiling, and still arrives', () => {
  const g = new Ginga({ contact: false, self: false });
  const a = g.add(mannequin());
  const arm = a.bones.leftUpperArm;
  run(g, 5);
  const wanted = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 2.6);
  const last = arm.quaternion.clone();
  let fastest = 0;
  for (let i = 0; i < 60; i++) {
    g.bodies[0]._restore();
    arm.quaternion.copy(wanted);
    g.update(DT);
    fastest = Math.max(fastest, last.angleTo(arm.quaternion) / DT);
    last.copy(arm.quaternion);
  }
  assert.ok(fastest < 15.1, `fastest ${fastest}`);
  assert.ok(arm.quaternion.angleTo(wanted) < 0.02);
});

const aim = (body, a, b) => worldOf(body.bones[b]).sub(worldOf(body.bones[a])).normalize();
const near = (v, x, y, z, slack = 0.02) => assert.ok(v.distanceTo(new Vector3(x, y, z).normalize()) < slack, `${v.toArray().map((n) => n.toFixed(2))} should be ${[x, y, z]}`);

test('a track passes through its keys and never goes past them', () => {
  const keys = [[0, 0], [0.2, 1], [0.6, 1], [0.8, -1]];
  for (const [t, v] of keys) assert.equal(sampleKeys(keys, t), v);
  for (let t = -0.1; t < 1; t += 0.01) assert.ok(Math.abs(sampleKeys(keys, t)) <= 1 + 1e-9);
  assert.equal(sampleKeys(keys, 0.4), 1);
});

test('a move aims the limbs, turns with the body and can be mirrored', () => {
  const punch = { duration: 1, tracks: { turn: [[0, 90]], rightUpperArm: [[0, [0, 1, 0]]], rightLowerArm: [[0, [0, 0, 1]]], leftUpperLeg: [[0, [1, -1, 0]]], lift: [[0, 0.3]] } };
  const g = new Ginga({ self: false, inertia: false });
  const b = g.add(mannequin());
  const height = worldOf(b.bones.hips).y;
  run(g, 1, () => b.pose(punch, 0.5));
  near(aim(b, 'rightUpperArm', 'rightLowerArm'), 0, 1, 0);
  near(aim(b, 'rightLowerArm', 'rightHand'), 1, 0, 0); // forward, after a quarter turn to the left
  near(aim(b, 'leftUpperLeg', 'leftLowerLeg'), 0, -1, -1);
  assert.ok(Math.abs(worldOf(b.bones.hips).y - height - 0.3 * b.scale) < 1e-6);
  run(g, 1, () => b.pose(punch, 0.5, { mirror: true }));
  near(aim(b, 'leftUpperArm', 'leftLowerArm'), 0, 1, 0);
  near(aim(b, 'leftLowerArm', 'leftHand'), -1, 0, 0);
  run(g, 1);
  near(aim(b, 'leftUpperArm', 'leftLowerArm'), 0, -0.27, 0.01); // nothing is left behind
  assert.ok(Math.abs(worldOf(b.bones.hips).y - height) < 1e-6);
});

test('a move fades in and out without a jolt, and works on a turned and moved model', () => {
  const g = new Ginga({ self: false });
  const model = mannequin();
  model.position.set(3, 0, -2);
  model.rotation.y = 1;
  const b = g.add(model);
  run(g, 10);
  const rest = worldOf(b.bones.rightHand);
  b.play({ duration: 0.8, tracks: { rightUpperArm: [[0, [0.3, -1, 0]], [0.4, [0.2, 1, 0.2]]], twist: [[0, 0], [0.4, 30]] } });
  let last = rest.clone();
  let step = 0;
  let top = 0;
  run(g, 90, () => {
    const now = worldOf(b.bones.rightHand);
    step = Math.max(step, now.distanceTo(last));
    top = Math.max(top, now.y);
    last = now;
  });
  assert.ok(top > 1.7, `the hand only got to ${top}`);
  assert.ok(step < 0.2, `the hand moved ${step} m in one frame`);
  assert.equal(b.playing, null);
  assert.ok(worldOf(b.bones.rightHand).distanceTo(rest) < 0.01);
});

test('a move with a mistake says where it is', () => {
  const b = new Ginga().add(mannequin());
  assert.throws(() => b.play({ duration: 1, tracks: { rightArm: [[0, [0, 1, 0]]] } }), /unknown track "rightArm"/);
  assert.throws(() => b.play({ duration: 1, tracks: { turn: [[0.5, 0], [0.2, 1]] } }), /must go up/);
  assert.throws(() => b.play({ duration: 1, tracks: { chest: [[0, 1]] } }), /should be/);
});

test('a character that looks at -Z inside its model moves the same way', () => {
  const outer = new Object3D();
  const inner = mannequin();
  inner.rotation.y = Math.PI;
  outer.add(inner);
  const g = new Ginga({ self: false, inertia: false });
  const b = g.add(outer);
  run(g, 1, () => b.pose({ duration: 1, tracks: { rightUpperArm: [[0, [0, 0, 1]]], leftUpperArm: [[0, [1, 0, 0]]] } }, 0));
  near(aim(b, 'rightUpperArm', 'rightLowerArm'), 0, 0, -1);
  near(aim(b, 'leftUpperArm', 'leftLowerArm'), -1, 0, 0);
});

test('opposite directions are joined by an arc, at an even pace', () => {
  const g = new Ginga({ self: false, inertia: false });
  const b = g.add(mannequin());
  const move = { duration: 1, tracks: { rightUpperArm: [[0, [0.1, -1, 0]], [1, [0.1, 1, 0.05]]] } };
  let last = null;
  let most = 0;
  for (let t = 0; t <= 1; t += 1 / 60) {
    run(g, 1, () => b.pose(move, t));
    const now = aim(b, 'rightUpperArm', 'rightLowerArm');
    if (last) most = Math.max(most, now.angleTo(last));
    last = now;
  }
  assert.ok(most < 0.11, `turned ${most} rad in one frame`); // an even pace is 0.052
});

test('with air, a foot stays on the floor however the legs bend', () => {
  const g = new Ginga({ self: false, inertia: false });
  const model = mannequin();
  model.position.y = 2;
  const b = g.add(model);
  const low = () => Math.min(worldOf(b.bones.leftFoot).y, worldOf(b.bones.rightFoot).y);
  const stand = low();
  const squat = { rightUpperLeg: [[0, [0, -0.5, 1]]], rightLowerLeg: [[0, [0, -1, -0.5]]], leftUpperLeg: [[0, [0.5, -0.6, 0.6]]] };
  run(g, 1, () => b.pose({ duration: 1, tracks: { ...squat, air: [[0, 0]] } }, 0));
  assert.ok(Math.abs(low() - stand) < 1e-6);
  run(g, 1, () => b.pose({ duration: 1, tracks: { ...squat, air: [[0, 0.4]] } }, 0));
  assert.ok(Math.abs(low() - stand - 0.4 * b.scale) < 1e-6);
});

test('dancing a salsa, no arm goes through the waist of the partner', () => {
  const { fps, people } = JSON.parse(readFileSync(new URL('../demo/salsa.json', import.meta.url)));
  const g = new Ginga({ ground: 0 });
  const bodies = people.map(() => g.add(mannequin()));
  const worst = { depth: 0 };
  for (let t = 0; t < people[0].move.duration; t += 1 / 60) {
    const k = Math.min(Math.floor(t * fps), people[0].place.length - 2);
    bodies.forEach((b, i) => {
      const [p, q] = [people[i].place[k], people[i].place[k + 1]];
      b.model.position.set(p[0] + (q[0] - p[0]) * (t * fps - k), 0, p[1] + (q[1] - p[1]) * (t * fps - k));
      b.pose(people[i].move, t);
    });
    g.update(1 / 60);
    if (t < 0.3) continue;
    const parts = bodies.map((b) => {
      b.model.updateMatrixWorld(true);
      b.contact.read();
      return b.contact.capsules;
    });
    for (const [mine, theirs] of [parts, [...parts].reverse()]) {
      const waist = theirs.find((c) => c.from === 'hips');
      for (const c of mine) {
        if (!/LowerArm|Hand/.test(c.from)) continue;
        const depth = c.radius + waist.radius - closestSegments(c.a, c.b, waist.a, waist.b).distance;
        if (depth > worst.depth) Object.assign(worst, { depth, t, part: c.from });
      }
    }
  }
  assert.ok(worst.depth < 0.05, `${worst.part} was ${worst.depth.toFixed(3)} m inside at ${worst.t.toFixed(2)} s`);
});

/** Two characters face to face, `apart` metres from each other, with fingers so that the palms are known. */
function couple(options = {}, apart = 0.7) {
  const g = new Ginga(options);
  const [a, b] = [0, 1].map((i) => {
    const model = mannequin();
    for (const side of ['Left', 'Right']) {
      const hand = model.getObjectByName(`mixamorig${side}Hand`);
      // Arms down, palms to the thighs: the index is in front.
      for (const [name, z] of [['Index', 0.03], ['Pinky', -0.03]]) {
        const knuckle = new Bone();
        knuckle.name = `mixamorig${side}Hand${name}1`;
        knuckle.position.set(0, -0.09, z);
        const tip = new Bone();
        tip.name = `mixamorig${side}Hand${name}2`;
        tip.position.set(0, -0.04, 0);
        knuckle.add(tip);
        hand.add(knuckle);
      }
    }
    model.position.z = i * apart;
    model.rotation.y = i * Math.PI;
    model.updateMatrixWorld(true);
    return g.add(model);
  });
  return { g, a, b };
}
const forward = { duration: 1, tracks: { rightUpperArm: [[0, [0.1, -1, 0.4]]], rightLowerArm: [[0, [0, -0.1, 1]]] } };

test('the palm is on the side of the hand that looks at the thigh', () => {
  const { g, a, b } = couple();
  const h = g.hold(a, 'leftHand', b, 'rightHand');
  // Left side is +x, so the left palm looks to -x and the right one to +x.
  assert.ok(h.palms[0].normal.x < -0.99);
  assert.ok(h.palms[1].normal.x > 0.99);
});

test('two hands meet palm to palm, stay together, and let go', () => {
  const { g, a, b } = couple();
  const pose = () => (a.pose(forward, 0), b.pose(forward, 0));
  run(g, 30, pose);
  const h = g.hold(a, 'rightHand', b, 'rightHand', { grip: 0.5 });
  run(g, 40, pose);
  assert.ok(h.touching && h.weight === 1, `${h.distance} m apart`);
  for (const p of h.palms) p.read();
  const facing = h.palms[0].out.dot(h.palms[1].out);
  assert.ok(facing < -0.95, `palms at ${facing}`);
  run(g, 60, () => {
    pose();
    assert.ok(h.distance < 0.01);
  });
  h.release();
  run(g, 60, pose);
  assert.equal(g.holds.length, 0);
});

test('a hold follows two characters that walk, and gives up when the arms are short', () => {
  const { g, a, b } = couple();
  const pose = () => (a.pose(forward, 0), b.pose(forward, 0));
  const h = g.hold(a, 'rightHand', b, 'rightHand');
  run(g, 40, pose);
  run(g, 60, () => {
    pose();
    a.model.position.x += 0.02;
    b.model.position.x += 0.02;
    assert.ok(h.distance < 0.01);
  });
  let jump = 0;
  let was = worldOf(a.bones.rightHand).x;
  run(g, 120, () => {
    pose();
    b.model.position.z += 0.03;
    const now = worldOf(a.bones.rightHand).x;
    jump = Math.max(jump, Math.abs(now - was));
    was = now;
  });
  assert.equal(h.weight, 0);
  assert.equal(h.reachable, false);
  assert.ok(jump < 0.06);
  assert.equal(g.holds.length, 1); // still asked for: it comes back when they do
  run(g, 120, () => {
    pose();
    b.model.position.z -= 0.03;
  });
  run(g, 30, pose);
  assert.ok(h.touching);
});

test('one hand serves one hold at a time', () => {
  const { g, a, b } = couple();
  const first = g.hold(a, 'rightHand', b, 'rightHand');
  const second = g.hold(a, 'rightHand', b, 'leftHand');
  run(g, 40, () => (a.pose(forward, 0), b.pose(forward, 0)));
  assert.equal(first.weight, 1);
  assert.equal(second.weight, 0);
});

test('a palm lands on the surface of something round and follows it', () => {
  const { g, a } = couple({}, 3);
  const dog = new Vector3(-0.2, 0.9, 0.35);
  const h = g.touch(a, 'rightHand', dog, { radius: 0.1, side: new Vector3(0, 1, 0), grip: 0.6 });
  const pose = () => a.pose(forward, 0);
  run(g, 40, pose);
  run(g, 60, () => {
    pose();
    dog.x -= 0.001;
    assert.ok(h.distance < 0.02, `${h.distance}`);
  });
  const palm = h.palms[0].read();
  assert.ok(Math.abs(palm.point.distanceTo(dog) - 0.1) < 0.01);
  assert.ok(palm.out.y < -0.8, 'the palm looks down at it');
});

test('hold and touch explain what is wrong', () => {
  const { g, a, b } = couple();
  assert.throws(() => g.hold(a, 'leftFoot', b, 'rightHand'), /leftHand or rightHand/);
  assert.throws(() => g.hold(a, 'leftHand', a, 'rightHand'), /two characters/);
  g.hold(a, 'leftHand', b, 'rightHand');
  g.remove(b);
  assert.equal(g.holds.length, 0);
});

test('with ground, no hand goes under it, and a hand that leans lies flat', () => {
  const { g, a } = couple({ ground: 0 }, 3);
  // On all fours, with the hands animated 10 cm under the floor.
  const pose = () => {
    a.model.position.y = -0.95;
    a.pose({ duration: 1, tracks: { rightUpperArm: [[0, [0.15, -1, 0.2]]], rightLowerArm: [[0, [0, -1, 0.1]]] } }, 0);
  };
  run(g, 5, pose);
  const lowest = () => a.palms[1].read().lowest();
  a.model.position.y = -0.95;
  run(g, 5, () => ((a.model.position.y = -0.88), a.pose({ duration: 1, tracks: { rightUpperArm: [[0, [0.15, -1, 0.2]]], rightLowerArm: [[0, [0, -1, 0.1]]] } }, 0)));
  assert.ok(lowest() > -0.002, `${lowest()} m`);
  const h = g.touch(a, 'rightHand', 'ground');
  run(g, 50, () => ((a.model.position.y = -0.88), a.pose({ duration: 1, tracks: { rightUpperArm: [[0, [0.15, -1, 0.2]]], rightLowerArm: [[0, [0, -1, 0.1]]] } }, 0)));
  assert.ok(h.weight === 1 && h.palms[0].read().out.y < -0.9, `palm at ${h.palms[0].out.y}`);
  assert.ok(lowest() > -0.002);
  // Standing up, the hand is far from the ground and the hold waits.
  run(g, 60, () => ((a.model.position.y = 0), a.pose(forward, 0)));
  assert.equal(h.weight, 0);
});

test('a palm rests on the own body and follows it, also over clothes', () => {
  for (const [part, up] of [['leftUpperArm', -0.15], ['head', 1.2], ['body', -0.2], ['leftKnee', null]]) {
    const { g, a } = couple({}, 3);
    const pose = () => {
      a.pose(part === 'leftKnee'
        ? { duration: 1, tracks: { chest: [[0, [0, 0.6, 1]]], leftUpperLeg: [[0, [0, 0, 1]]], rightUpperArm: [[0, [-0.4, -1, 0.5]]], rightLowerArm: [[0, [-0.5, -0.6, 0.7]]] } }
        : { duration: 1, tracks: { rightUpperArm: [[0, [0.2, up > 0 ? 0.3 : -1, 0.6]]], rightLowerArm: [[0, [-1, up, up > 0 ? -0.2 : 0.35]]] } }, 0);
    };
    run(g, 30, pose);
    const h = g.touch(a, 'rightHand', part, { grip: 0.5 });
    run(g, 60, pose);
    assert.ok(h.touching, `${part}: ${h.distance.toFixed(3)} m, reachable ${h.reachable}`);
    a.model.position.x += 0.5;
    a.teleport();
    run(g, 40, pose);
    assert.ok(h.touching, `${part} after a cut: ${h.distance}`);
  }
  const { g, a } = couple({}, 3);
  assert.throws(() => g.touch(a, 'rightHand', 'elbow'), /knows these parts/);
  assert.throws(() => g.touch(a, 'rightHand', 3), /touch\(\) takes/);
});

test('clothes push the palm out to where the cloth is', () => {
  const { g, a } = couple({}, 3);
  const pose = () => a.pose({ duration: 1, tracks: { rightUpperArm: [[0, [0.2, -1, 0.6]]], rightLowerArm: [[0, [-1, -0.2, 0.35]]] } }, 0);
  run(g, 20, pose);
  const h = g.touch(a, 'rightHand', 'body');
  run(g, 60, pose);
  const axis = worldOf(a.bones.chest);
  const bare = Math.hypot(h.palms[0].read().point.x - axis.x, h.palms[0].point.z - axis.z);
  h.release();
  run(g, 40, pose);
  const shirt = new Mesh(new CylinderGeometry(0.19, 0.19, 0.6, 40, 24));
  shirt.position.set(0, 1.2, 0);
  const dressed = g.touch(a, 'rightHand', 'body', { clothes: shirt });
  run(g, 60, pose);
  const now = Math.hypot(dressed.palms[0].read().point.x - axis.x, dressed.palms[0].point.z - axis.z);
  assert.ok(now > bare + 0.02 && Math.abs(now - 0.19) < 0.02, `${bare} then ${now}`);
});

test('a planted foot does not move while the hips do', () => {
  const g = new Ginga({ self: false, inertia: false });
  const a = g.add(mannequin());
  const wall = new Vector3(-0.1, 0.45, -0.3);
  const p = g.plant(a, 'rightFoot', { at: wall, normal: new Vector3(0, 0, 1), toes: new Vector3(0, -1, 0) });
  run(g, 30);
  const first = worldOf(a.bones.rightFoot);
  let moved = 0;
  run(g, 120, (i) => {
    moved = Math.max(moved, worldOf(a.bones.rightFoot).distanceTo(first));
    a.model.position.x = 0.06 * Math.sin(i / 9);
    a.model.position.y = 0.03 * Math.sin(i / 7);
  });
  assert.ok(p.weight === 1 && p.distance < 1e-3, `${p.distance}`);
  assert.ok(moved < 1e-3, `moved ${moved}`);
  // Too far for the leg: it lets go, and takes the same place when it is back.
  run(g, 40, () => (a.model.position.z = 2));
  assert.equal(p.weight, 0);
  run(g, 40, () => (a.model.position.z = 0));
  assert.ok(p.weight === 1 && worldOf(a.bones.rightFoot).distanceTo(first) < 1e-3);
  p.release();
  run(g, 30);
  assert.equal(g.plants.length, 0);
});

test('a foot is planted where it is, and goes with what it is on', () => {
  const g = new Ginga({ self: false, inertia: false });
  const a = g.add(mannequin());
  const board = new Object3D();
  const before = worldOf(a.bones.leftFoot);
  const p = g.plant(a, 'leftFoot', { on: board });
  run(g, 20);
  assert.ok(worldOf(a.bones.leftFoot).distanceTo(before) < 1e-3);
  run(g, 30, () => {
    a.model.position.y = -0.05;
    board.position.z += 0.004;
  });
  assert.ok(Math.abs(worldOf(a.bones.leftFoot).z - before.z - 0.12) < 2e-3, `${worldOf(a.bones.leftFoot).z - before.z}`);
  assert.ok(p.distance < 1e-3);
  assert.throws(() => g.plant(a, 'leftHand'), /leftFoot or rightFoot/);
});

test('a correction never jumps, however sudden its cause', () => {
  const worst = (ease) => {
    const { g, a, b } = couple({ ease }, 3);
    const pose = () => (a.pose(forward, 0), b.pose(forward, 0));
    run(g, 30, pose);
    const track = [];
    let most = 0;
    // From one frame to the next, somebody is standing in the way of the hand.
    b.model.position.z = 0.42;
    b.teleport();
    run(g, 40, () => {
      pose();
      track.unshift(worldOf(a.bones.rightHand).sub(worldOf(a.bones.rightUpperArm)));
      if (track.length > 3) track.pop();
      if (track.length === 3) most = Math.max(most, track[0].clone().add(track[2]).addScaledVector(track[1], -2).length());
    });
    return most;
  };
  const [free, eased] = [worst(0), worst(60)];
  assert.ok(eased < 0.022 && eased < free, `${eased} with, ${free} without`);
});

test('the forearm rolls with the palm, and the fingers stay out of the other hand', () => {
  const { g, a, b } = couple();
  const pose = () => (a.pose(forward, 0), b.pose(forward, 0));
  const h = g.hold(a, 'rightHand', b, 'rightHand');
  run(g, 60, pose);
  for (const [mine, theirs] of [h.palms, [...h.palms].reverse()]) {
    mine.read();
    theirs.read();
    for (const bone of mine.fingers) assert.ok(!theirs.covers(worldOf(bone)), bone.name);
  }
});

test('a skeleton with names nobody knows is read by its shape', () => {
  const known = findBones(mannequin());
  for (const turn of [0, Math.PI, 1]) {
    let i = 0;
    const model = mannequin(() => `joint_${i++}`);
    model.rotation.y = turn;
    const byShape = findBones(model);
    const order = [];
    model.traverse((o) => o.isBone && order.push(o));
    const reference = [];
    const other = mannequin();
    other.traverse((o) => o.isBone && reference.push(o.name));
    for (const role of ['hips', 'chest', 'neck', 'head', 'leftUpperArm', 'leftHand', 'rightLowerArm', 'leftUpperLeg', 'rightFoot']) {
      assert.equal(reference[order.indexOf(byShape[role])], known[role].name, `${role}, turned ${turn}`);
    }
  }
});

test('rigs that cannot work say why', () => {
  const rig = mannequin();
  const foot = rig.getObjectByName('mixamorigLeftFoot');
  rig.attach(foot);
  assert.throws(() => findBones(rig), /does not hang from.*control rig/);
  const bust = mannequin();
  bust.getObjectByName('mixamorigHips').name = 'x';
  for (const n of ['LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg']) bust.getObjectByName(`mixamorig${n}`).name = `x${n}`;
  bust.getObjectByName('mixamorigLeftUpLeg')?.removeFromParent();
  bust.getObjectByName('xLeftUpLeg').removeFromParent();
  bust.getObjectByName('xRightUpLeg').removeFromParent();
  assert.throws(() => findBones(bust), /could not find any leg/);
});

test('two touches at once each measure their own distance', () => {
  const { g, a } = couple({}, 3);
  const tracks = {};
  for (const s of ['left', 'right']) {
    tracks[`${s}UpperArm`] = [[0, [0.2, -1, 0.6]]];
    tracks[`${s}LowerArm`] = [[0, [-0.6, -0.2, 0.6]]];
  }
  const pose = () => a.pose({ duration: 1, tracks }, 0);
  run(g, 20, pose);
  const one = g.touch(a, 'leftHand', 'body');
  const two = g.touch(a, 'rightHand', worldOf(a.bones.head).add(new Vector3(-0.2, -0.2, 0.3)), { radius: 0.05 });
  run(g, 60, pose);
  assert.ok(one.distance < 0.02 && two.distance < 0.02, `${one.distance} ${two.distance}`);
});

/** A hand with four fingers of three bones and a thumb, flat, on the end of each arm. */
function fingers(model) {
  for (const [side, s] of [['Left', 1], ['Right', -1]]) {
    const hand = model.getObjectByName(`mixamorig${side}Hand`);
    hand.getObjectByName(`mixamorig${side}HandMiddle2`)?.removeFromParent();
    const chain = (name, x, z, y, long) => {
      let from = hand;
      for (let i = 1; i < 5; i++) {
        const b = new Bone();
        b.name = `mixamorig${side}Hand${name}${i}`;
        b.position.set(i === 1 ? x : 0, i === 1 ? y : -long, i === 1 ? z : name === 'Thumb' ? 0.012 : 0);
        from.add(b);
        from = b;
      }
    };
    chain('Index', 0, 0.03, -0.09, 0.03);
    chain('Middle', 0, 0.01, -0.092, 0.032);
    chain('Ring', 0, -0.01, -0.09, 0.03);
    chain('Pinky', 0, -0.03, -0.085, 0.024);
    chain('Thumb', -0.008 * s, 0.025, -0.02, 0.03);
  }
  return model;
}
const arms = (upper, lower) => ({ duration: 1, tracks: { rightUpperArm: [[0, upper]], rightLowerArm: [[0, lower]] } });

test('a handshake locks at the thumbs, closes the fingers around and shakes', () => {
  const g = new Ginga({ ground: 0 });
  const [a, b] = [0, 1].map((i) => {
    const m = fingers(mannequin());
    m.position.z = i * 0.72;
    m.rotation.y = i * Math.PI;
    return g.add(m);
  });
  const reach = arms([0.12, -1, 0.35], [-0.05, -0.1, 1]);
  const pose = () => [a, b].forEach((c) => c.pose(reach, 0));
  run(g, 30, pose);
  const h = g.shake(a, b);
  const heights = [];
  run(g, 130, () => {
    pose();
    heights.push(worldOf(a.bones.rightHand).y);
  });
  assert.ok(h.touching && h.weight === 1, `${h.distance} m`);
  const [p, q] = h.palms.map((x) => x.read());
  assert.ok(p.out.dot(q.out) < -0.9, 'the palms face each other');
  const point = (x) => x.along.clone().transformDirection(x.hand.matrixWorld);
  assert.ok(point(p).y < -0.2 && point(q).y < -0.2, 'the hands cross on the diagonal');
  assert.ok(Math.max(...p.bent) > 0.5, `the fingers close: ${Math.max(...p.bent)}`);
  assert.ok(Math.max(...heights.slice(30)) - Math.min(...heights.slice(30)) > 0.03, 'they shake');
  assert.throws(() => g.hold(a, 'rightHand', b, 'leftHand', { clasp: true }), /two right hands/);
  h.release();
  run(g, 60, pose);
  assert.equal(g.holds.length, 0);
});

test('arms cross on their own, either way, and go back', () => {
  for (const top of ['right', 'left']) {
    const g = new Ginga({ ground: 0 });
    const a = g.add(fingers(mannequin()));
    const down = { duration: 1, tracks: { leftUpperArm: [[0, [0.1, -1, 0]]], rightUpperArm: [[0, [0.1, -1, 0]]], leftLowerArm: [[0, [0.05, -1, 0.1]]], rightLowerArm: [[0, [0.05, -1, 0.1]]] } };
    const pose = () => a.pose(down, 0);
    run(g, 20, pose);
    const rest = worldOf(a.bones.rightHand);
    const fold = g.crossArms(a, { top });
    run(g, 90, pose);
    assert.ok(fold.touching, `${top}: ${fold.over.distance} ${fold.under.distance}`);
    const left = worldOf(a.bones.leftHand);
    const right = worldOf(a.bones.rightHand);
    assert.ok(left.x < right.x, `${top}: the hands are on the other side: ${left.x} ${right.x}`);
    assert.ok(a.selfOverlap().forearm < 0.05, `${top}: ${a.selfOverlap().forearm}`);
    fold.release();
    run(g, 90, pose);
    assert.ok(worldOf(a.bones.rightHand).distanceTo(rest) < 0.01, 'back to the animation');
    assert.equal(g.holds.length, 0);
  }
});

test('a hold never folds the wrist', () => {
  const g = new Ginga({ ground: 0 });
  const [a, b] = [0, 1].map((i) => {
    const m = fingers(mannequin());
    m.position.z = i * 0.45;
    m.rotation.y = i * Math.PI;
    return g.add(m);
  });
  const up = arms([0.2, -1, 0.1], [0, 1, 0.3]);
  const pose = () => [a, b].forEach((c) => c.pose(up, 0));
  run(g, 30, pose);
  const h = g.shake(a, b, { pumps: 0 });
  run(g, 90, pose);
  assert.ok(h.touching, `${h.distance} m`);
  for (const p of h.palms) {
    p.read();
    const hand = p.along.clone().transformDirection(p.hand.matrixWorld);
    const arm = p.wrist.clone().sub(worldOf(p.lower));
    assert.ok(hand.angleTo(arm) < 0.95, `${(hand.angleTo(arm) * 57.3).toFixed(0)} degrees`);
  }
});

test('joints stop where a person stops', () => {
  const angle = (x, y, z) => worldOf(y).sub(worldOf(x)).angleTo(worldOf(z).sub(worldOf(y))) * 57.3;
  const crazy = { duration: 1, tracks: { rightUpperArm: [[0, [0.1, -0.2, -1]]], leftUpperArm: [[0, [0.3, -1, 0]]], leftLowerArm: [[0, [-0.25, 1, 0.1]]], leftUpperLeg: [[0, [0.1, 0.95, 0.3]]], leftLowerLeg: [[0, [0, -1, 0.1]]] } };
  const shown = (joints) => {
    const g = new Ginga({ self: false, inertia: false, joints });
    const a = g.add(mannequin());
    a.model.rotation.y = 1;
    run(g, 5, () => a.pose(crazy, 0));
    const { bones } = a;
    const arm = worldOf(bones.rightLowerArm).sub(worldOf(bones.rightUpperArm)).normalize();
    const front = new Vector3(Math.sin(1), 0, Math.cos(1));
    const thigh = worldOf(bones.leftLowerLeg).sub(worldOf(bones.leftUpperLeg)).normalize();
    return { elbow: angle(bones.leftUpperArm, bones.leftLowerArm, bones.leftHand), knee: angle(bones.leftUpperLeg, bones.leftLowerLeg, bones.leftFoot), back: Math.asin(-arm.dot(front)) * 57.3, hip: thigh.angleTo(new Vector3(0, -1, 0)) * 57.3 };
  };
  const free = shown(false);
  const held = shown(true);
  assert.ok(free.elbow > 155 && held.elbow < 150, `elbow ${free.elbow} ${held.elbow}`);
  assert.ok(free.back > 70 && held.back < 60, `shoulder ${free.back} ${held.back}`);
  assert.ok(free.hip > 150 && held.hip < 131, `hip ${free.hip} ${held.hip}`);
  assert.ok(held.knee < 148, `knee ${held.knee}`);
  assert.ok(shown({ elbow: 100 }).elbow < 102, 'own degrees');
});

test('fingers go between fingers', () => {
  const g = new Ginga({ ground: 0 });
  const [a, b] = [0, 1].map((i) => {
    const m = fingers(mannequin());
    m.position.x = i * 0.62;
    return g.add(m);
  });
  const side = { duration: 1, tracks: { leftUpperArm: [[0, [0.3, -1, 0.05]]], leftLowerArm: [[0, [0.22, -1, 0.28]]], rightUpperArm: [[0, [0.3, -1, 0.05]]], rightLowerArm: [[0, [0.22, -1, 0.28]]] } };
  const pose = () => [a, b].forEach((c) => c.pose(side, 0));
  run(g, 30, pose);
  assert.throws(() => g.hold(a, 'leftHand', b, 'leftHand', { lace: true }), /left one and the other a right one/);
  const h = g.hold(a, 'leftHand', b, 'rightHand', { lace: true });
  run(g, 90, pose);
  assert.ok(h.touching && h.laced, `${h.distance} m`);
  const [p, q] = h.palms.map((x) => x.read());
  // Along the knuckles, the fingers of the two hands take turns.
  const line = worldOf(p.row[0].bones[0]).sub(worldOf(p.row[3].bones[0])).normalize();
  const order = [p, q].flatMap((x, i) => x.row.map((f) => [worldOf(f.bones[1]).dot(line), i])).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
  assert.ok(order.every((x, i) => i === 0 || x !== order[i - 1]), `they take turns: ${order}`);
  // The tips are on the back of the other hand.
  for (const [x, y] of [[p, q], [q, p]]) {
    for (const f of x.row) assert.ok(worldOf(f.bones[2]).sub(worldOf(y.hand)).dot(y.out) < 0.005, 'a finger went through to the back');
  }
  h.release();
  run(g, 60, pose);
  assert.equal(g.holds.length, 0);
});

test('a punch of the animation is not softened, and a glitch is', () => {
  const lag = (speeds) => {
    const g = new Ginga({ contact: false, self: false });
    const a = g.add(mannequin());
    const arm = a.bones.rightUpperArm;
    const wanted = new Quaternion();
    let angle = 0;
    const behind = [];
    let fastest = 0;
    const last = arm.quaternion.clone();
    for (const speed of [...Array(10).fill(0), ...speeds, ...Array(20).fill(0)]) {
      angle += speed * DT;
      arm.quaternion.copy(wanted.setFromAxisAngle(new Vector3(1, 0, 0), angle));
      g.update(DT);
      behind.push(arm.quaternion.angleTo(wanted));
      fastest = Math.max(fastest, last.angleTo(arm.quaternion) / DT);
      last.copy(arm.quaternion);
    }
    return { behind, fastest };
  };
  const punch = lag([24, 26, 26, 25, 24]).behind;
  assert.ok(punch[14] < 0.12, `when it lands it is ${punch[14]} rad behind`);
  assert.ok(Math.max(...punch.slice(16)) < 0.08, `after it lands it is ${Math.max(...punch.slice(16))} rad off`);
  assert.ok(lag([130]).fastest < 15.1, 'one frame');
  assert.ok(lag([90, 90]).fastest < 31, 'two frames, faster than anybody');
});

test('armour does not push the arms of its owner away', () => {
  const g = new Ginga({ inertia: false });
  const m = mannequin();
  const bones = [];
  m.traverse((o) => o.isBone && bones.push(o));
  // A sleeve of plates, three times as thick as an arm.
  const at = [];
  const index = [];
  for (const side of ['Left', 'Right']) {
    const arm = m.getObjectByName(`mixamorig${side}Arm`);
    for (let i = 0; i < 400; i++) {
      const p = new Vector3(Math.cos(i) * 0.14, -0.27 * (i / 400), Math.sin(i) * 0.14).applyMatrix4(arm.matrixWorld);
      at.push(p.x, p.y, p.z);
      index.push(bones.indexOf(arm), 0, 0, 0);
    }
  }
  const skin = new BufferGeometry();
  skin.setAttribute('position', new Float32BufferAttribute(at, 3));
  skin.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4));
  skin.setAttribute('skinWeight', new Float32BufferAttribute(index.map((_, i) => (i % 4 ? 0 : 1)), 4));
  const mesh = new SkinnedMesh(skin);
  m.add(mesh);
  mesh.bind(new Skeleton(bones));
  const a = g.add(m);
  assert.ok(a.self.arms[0].particles[0].radius > 0.1, 'the sleeve was not measured');
  const before = worldOf(a.bones.leftHand);
  run(g, 30);
  const moved = worldOf(a.bones.leftHand).distanceTo(before);
  assert.ok(moved < 0.01, `the hand went ${moved} m away`);
});

test('an eased change of pose is not taken for a blow, and an asked limb is let through', () => {
  const wanted = new Quaternion();
  const play = (options, strike) => {
    const g = new Ginga({ contact: false, self: false, ...options });
    const a = g.add(mannequin());
    const leg = a.bones.rightUpperLeg;
    let angle = 0;
    let behind = 0;
    for (let i = 0; i < 40; i++) {
      // What programs do: a share of the way on every frame, all of a sudden.
      if (i >= 10) angle += (1.4 - angle) * 0.35;
      leg.quaternion.copy(wanted.setFromAxisAngle(new Vector3(1, 0, 0), -angle));
      if (strike) a.strike('rightFoot');
      g.update(DT);
      if (i >= 11) behind = Math.max(behind, leg.quaternion.angleTo(wanted));
    }
    return behind;
  };
  assert.ok(play({}) > 0.3, 'the pose was let through as it is');
  assert.ok(play({ strikes: 'asked' }) > 0.3);
  assert.ok(play({ strikes: 'asked' }, true) < play({ strikes: 'asked' }) * 0.75);
});

test('a kick touches the ball at the right instant and goes on', () => {
  const g = new Ginga({ ground: 0, strikes: 'asked' });
  const a = g.add(mannequin());
  const ball = new Mesh(new SphereGeometry(0.11));
  const ahead = new Vector3(0, 0, 1);
  const kick = { duration: 1, tracks: { rightUpperLeg: [[0, [0, -1, 0]], [0.3, [0.05, -1, -0.75]], [0.5, [0.02, -1, 0.55]], [0.62, [0, -0.7, 1]], [1, [0, -1, 0]]], rightLowerLeg: [[0, [0, -1, 0]], [0.3, [0, -0.25, -1]], [0.5, [0, -1, 0.4]], [0.6, [0, -0.7, 1]], [1, [0, -1, 0]]] } };
  let before = -Infinity;
  for (let i = 0; i <= 36; i++) {
    const time = 0.5 - i / 60;
    ball.position.set(-0.09, 0.11, 0.42 + Math.max(0, -time) * 14);
    a.pose(kick, i / 60);
    a.strike('rightFoot', { at: ball, radius: 0.11, time, direction: ahead });
    g.update(DT);
    if (i === 30) assert.ok(Math.abs(a.strikers[3].gap()) < 0.01, `${a.strikers[3].gap()} m`);
    const now = worldOf(a.bones.rightFoot).z;
    if (i >= 30 && i < 33) assert.ok(now > before - 0.002, 'the foot came back');
    before = now;
  }
  assert.throws(() => a.strike('rightFoot', { at: ball }), /needs `time`/);
  assert.throws(() => a.strike('rightKnee'), /strike\(\) takes/);
});
