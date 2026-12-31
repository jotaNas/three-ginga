import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnimationClip, AnimationMixer, CylinderGeometry, DataUtils, Float32BufferAttribute, MeshStandardMaterial, Object3D, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3, VectorKeyframeTrack } from 'three';
import { Ginga } from '../src/index.js';
import { Crowd, bakeCrowd } from '../src/crowd.js';
import { mannequin, worldOf } from './mannequin.mjs';

const DT = 1 / 60;
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const turned = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
const bone = (root, name) => root.getObjectByName(`mixamorig${name}`);

/** Legs that swing, made by hand: heel, stance and a knee that folds to come forward. `stride` is in radians. */
function walk(root, t, stride = 0.42) {
  for (const [side, phase] of [['Left', 0], ['Right', Math.PI]]) {
    const a = t * Math.PI * 2 + phase;
    const hip = -stride * Math.cos(a);
    const fold = Math.max(0, -Math.sin(a)) * 0.9;
    bone(root, `${side}UpLeg`).quaternion.copy(turned(X, hip - fold * 0.45));
    bone(root, `${side}Leg`).quaternion.copy(turned(X, fold));
    bone(root, `${side}Foot`).quaternion.copy(turned(X, -hip - fold * 0.55));
  }
  // The hips go down when the legs open, or no foot would reach the ground.
  bone(root, 'Hips').position.y = 0.95 - 0.83 * (1 - Math.cos(stride * Math.cos(t * Math.PI * 2)));
}

/** Centimetres per second that the feet slide, and the furthest a knee jumps in a frame. */
function slides(feet, speed, turn = 0) {
  const g = new Ginga({ ground: 0, inertia: false, feet });
  const b = g.add(mannequin());
  // The sole of the mannequin is at the height its ankles have when it stands.
  let slid = 0;
  for (let i = 0; i < 400; i++) {
    b.model.quaternion.multiply(turned(Y, turn * DT));
    b.model.position.addScaledVector(new Vector3(0, 0, 1).applyQuaternion(b.model.quaternion), speed * DT);
    if (speed) walk(b.model, i * DT * 0.95);
    g.update(DT);
    const s = b.footSlide(0);
    if (i > 100) slid += s;
  }
  return { slid: (slid / (300 * DT)) * 100, body: b };
}

test('a foot on the ground does not slide when the stride does not fit the speed', () => {
  const off = slides(false, 1.7).slid;
  const { slid } = slides(true, 1.7);
  assert.ok(off > 15, `it slides without it (${off.toFixed(1)} cm/s)`);
  assert.ok(slid < off * 0.25, `and not with it (${slid.toFixed(1)} against ${off.toFixed(1)} cm/s)`);
});

test('turning on the spot takes steps instead of spinning the feet', () => {
  const off = slides(false, 0, 1.4).slid;
  const { slid, body } = slides(true, 0, 1.4);
  assert.ok(slid < off * 0.45, `${slid.toFixed(1)} against ${off.toFixed(1)} cm/s`);
  const toes = new Vector3(0, 0, 1).applyQuaternion(body.bones.leftFoot.getWorldQuaternion(new Quaternion()));
  const ahead = new Vector3(0, 0, 1).applyQuaternion(body.model.quaternion);
  assert.ok(toes.angleTo(ahead) < 0.8, 'the feet go after the body');
});

test('feet need a ground, and leave alone the leg that has something else to do', () => {
  assert.throws(() => new Ginga({ feet: true }), /ground/);
  const g = new Ginga({ ground: 0, feet: true, inertia: false });
  const b = g.add(mannequin());
  const ball = new Vector3(0.12, 0.3, 0.35);
  for (let i = 0; i < 30; i++) {
    b.reach('leftFoot', ball);
    g.update(DT);
  }
  assert.ok(worldOf(b.bones.leftFoot).distanceTo(ball) < 0.01);
});

test('weight does not change a pose that is still, and lets the hand arrive after the arm', () => {
  const still = new Ginga({ weight: 1, inertia: false });
  const s = still.add(mannequin());
  bone(s.model, 'LeftArm').quaternion.copy(turned(X, -0.7));
  const before = bone(s.model, 'LeftArm').quaternion.clone();
  for (let i = 0; i < 60; i++) still.update(DT);
  assert.ok(bone(s.model, 'LeftArm').quaternion.angleTo(before) < 0.01);

  const path = (weight) => {
    const g = new Ginga({ weight, inertia: false, self: false });
    const b = g.add(mannequin());
    const seen = [];
    for (let i = 0; i < 90; i++) {
      // An arm that swings and stops dead.
      bone(b.model, 'LeftArm').quaternion.copy(turned(X, -Math.min(1.2, i * 0.08)));
      g.update(DT);
      seen.push(worldOf(b.bones.leftHand));
    }
    return seen;
  };
  const [plain, heavy] = [path(0), path(1)];
  const stop = 15;
  const late = heavy[stop].distanceTo(plain[stop]);
  assert.ok(late > 0.01 && late < 0.12, `the hand is still on its way when the animation stops (${(late * 100).toFixed(1)} cm)`);
  assert.ok(heavy.at(-1).distanceTo(plain.at(-1)) < 0.01, 'and it arrives');
  const jolt = (l) => Math.max(...l.slice(2).map((p, i) => p.clone().add(l[i]).addScaledVector(l[i + 1], -2).length()));
  assert.ok(jolt(heavy) < jolt(plain) * 0.6, `softer (${jolt(heavy).toFixed(3)} against ${jolt(plain).toFixed(3)})`);
});

test('a hand that reaches is exact with weight on', () => {
  const g = new Ginga({ weight: 1, inertia: false });
  const b = g.add(mannequin());
  const p = new Vector3(0.3, 1.2, 0.35);
  for (let i = 0; i < 60; i++) {
    bone(b.model, 'Spine2').quaternion.copy(turned(Y, 0.4 * Math.sin(i * 0.3)));
    b.reach('leftHand', p);
    g.update(DT);
  }
  assert.ok(worldOf(b.bones.leftHand).distanceTo(p) < 0.01);
});

test('somebody who fell lets the arms and legs go down, and nothing goes under the ground', () => {
  const g = new Ginga({ ground: 0, inertia: false, self: false });
  const b = g.add(mannequin());
  const pose = () => {
    // On the back, one forearm up and one leg in the air.
    b.model.quaternion.copy(turned(X, -Math.PI / 2));
    b.model.position.set(0, 0.11, 0);
    bone(b.model, 'LeftForeArm').quaternion.copy(turned(X, -Math.PI / 2));
    bone(b.model, 'RightUpLeg').quaternion.copy(turned(X, -0.5));
  };
  pose();
  g.update(DT);
  const up = worldOf(b.bones.leftHand).y;
  assert.ok(up > 0.3, `the hand starts in the air (${up.toFixed(2)})`);
  const rest = b.rest();
  let lowest = Infinity;
  for (let i = 0; i < 90; i++) {
    pose();
    g.update(DT);
    for (const k of ['leftHand', 'rightHand', 'leftLowerArm', 'rightLowerArm', 'leftFoot', 'rightFoot', 'leftLowerLeg', 'rightLowerLeg']) lowest = Math.min(lowest, worldOf(b.bones[k]).y);
  }
  assert.ok(worldOf(b.bones.leftHand).y < 0.06, `the hand is on the ground (${worldOf(b.bones.leftHand).y.toFixed(3)})`);
  assert.ok(worldOf(b.bones.rightFoot).y < 0.13, `the foot too (${worldOf(b.bones.rightFoot).y.toFixed(3)})`);
  assert.ok(lowest > 0.02, `nothing under the ground (${lowest.toFixed(3)})`);
  rest.release();
  for (let i = 0; i < 40; i++) {
    pose();
    g.update(DT);
  }
  assert.ok(Math.abs(worldOf(b.bones.leftHand).y - up) < 0.01, 'and it goes back to the animation');
});

/** A mannequin with skin on the left arm and the head. */
function dressed() {
  const root = mannequin();
  const bones = [];
  root.traverse((o) => o.isBone && bones.push(o));
  const geometry = new CylinderGeometry(0.05, 0.05, 0.6, 8, 12).translate(0.18, 1.2, 0);
  const n = geometry.attributes.position.count;
  const [arm, fore, head] = ['LeftArm', 'LeftForeArm', 'Head'].map((k) => bones.indexOf(bone(root, k)));
  const index = [];
  const weight = [];
  for (let i = 0; i < n; i++) {
    const w = Math.min(1, Math.max(0, (geometry.attributes.position.getY(i) - 0.95) / 0.5));
    index.push(...(i % 7 ? [arm, fore, 0, 0] : [head, 0, 0, 0]));
    weight.push(...(i % 7 ? [w, 1 - w, 0, 0] : [1, 0, 0, 0]));
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weight, 4));
  const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial());
  root.add(mesh);
  mesh.bind(new Skeleton(bones));
  const swing = new AnimationClip('swing', 1, [
    new QuaternionKeyframeTrack('mixamorigLeftArm.quaternion', [0, 0.5, 1], [0, -1.4, 0].flatMap((a) => turned(X, a).toArray())),
    new VectorKeyframeTrack('mixamorigHips.position', [0, 1], [0, 0.95, 0, 0, 0.95, 1.5]),
  ]);
  const wave = new AnimationClip('wave', 0.8, [new QuaternionKeyframeTrack('mixamorigLeftForeArm.quaternion', [0, 0.4, 0.8], [0, -2, 0].flatMap((a) => turned(X, a).toArray()))]);
  return { root, mesh, clips: [swing, wave] };
}

/** The same sums the graphics card does, for one person. */
function skin(crowd, i, vertex) {
  const { poses, parts } = crowd.baked;
  const { width, data } = poses.image;
  const a = parts[0].attributes;
  const o = i * 16;
  const at = (row, b) => Array.from({ length: 8 }, (_, k) => DataUtils.fromHalfFloat(data[(row * width + b * 2) * 4 + k]));
  const pose = (frame) => {
    const out = new Vector3();
    const v = new Vector3().fromBufferAttribute(a.position, vertex);
    for (let k = 0; k < 4; k++) {
      const w = a.boneWeight.array[vertex * 4 + k];
      if (w < 0.004) continue;
      const b = a.boneId.array[vertex * 4 + k];
      const [p, q] = [at(Math.floor(frame), b), at(Math.floor(frame) + 1, b)];
      const u = frame % 1;
      const s = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0 ? -1 : 1;
      const mix = p.map((x, n) => x + ((n < 4 ? s : 1) * q[n] - x) * u);
      const turn = new Quaternion(...mix.slice(0, 4)).normalize();
      out.addScaledVector(v.clone().applyQuaternion(turn).multiplyScalar(mix[7]).add(new Vector3(...mix.slice(4, 7))), w);
    }
    return out;
  };
  const d = crowd.data.subarray(o, o + 16);
  const out = pose(d[5]);
  if (d[7] > 0) out.lerp(pose(d[6]), d[7]);
  return out.multiplyScalar(d[4]).applyAxisAngle(Y, d[3]).add(new Vector3(d[0], d[1], d[2]));
}

test('somebody in a baked crowd has the same pose as the character, and stays in place', () => {
  const { root, mesh, clips } = dressed();
  const crowd = new Crowd(bakeCrowd(root, clips, { fps: 30 }), 3);
  crowd.set(1, { clip: 'swing', time: 0.31, position: new Vector3(4, 0, -2), turn: 0.8, scale: 1.1 }).update(0);
  const mixer = new AnimationMixer(root);
  mixer.clipAction(clips[0]).play();
  mixer.setTime(0.31);
  root.updateMatrixWorld(true);
  const travelled = new Vector3(0, 0, 0.31 * 1.5);
  let worst = 0;
  for (let v = 0; v < mesh.geometry.attributes.position.count; v += 5) {
    const p = new Vector3().fromBufferAttribute(mesh.geometry.attributes.position, v);
    (mesh.applyBoneTransform ?? mesh.boneTransform).call(mesh, v, p);
    const real = p.applyMatrix4(mesh.matrixWorld).sub(travelled).multiplyScalar(1.1).applyAxisAngle(Y, 0.8).add(new Vector3(4, 0, -2));
    worst = Math.max(worst, real.distanceTo(skin(crowd, 1, v)));
  }
  assert.ok(worst < 0.004, `at most 4 mm apart (${(worst * 1000).toFixed(1)} mm)`);
});

test('a crowd goes from one clip to another without a jump, and says which clips it has', () => {
  const { root, clips } = dressed();
  const before = root.getObjectByName('mixamorigLeftArm').quaternion.clone();
  const baked = bakeCrowd(root, clips);
  assert.ok(root.getObjectByName('mixamorigLeftArm').quaternion.equals(before), 'the character is left as it was');
  const crowd = new Crowd(baked, 2);
  assert.throws(() => crowd.play(0, 'jump'), /swing, wave/);
  crowd.set(0, { clip: 'swing', time: 0.45 }).update(0);
  let last = skin(crowd, 0, 5);
  let most = 0;
  crowd.play(0, 'wave', 0.4);
  for (let i = 0; i < 60; i++) {
    crowd.update(DT);
    const now = skin(crowd, 0, 5);
    most = Math.max(most, now.distanceTo(last));
    last = now;
  }
  assert.ok(most < 0.06, `no jump (${(most * 100).toFixed(1)} cm in a frame)`);
  assert.equal(crowd.names[crowd.clip[0]], 'wave');
  const yaw = (x, z) => crowd.watch(1, new Vector3(x, 1.6, z)).data[16 + 12];
  assert.ok(Math.abs(yaw(5, 5) - Math.PI / 4) < 1e-6, 'the head turns to it');
  assert.ok(yaw(5, -1) <= 1.2 && Math.abs(yaw(0.01, -5)) < 0.02, 'as far as a neck goes, and not over the shoulder');
  const other = new Crowd(baked, 5);
  crowd.dispose();
  assert.ok(other.children[0].geometry.attributes.position, 'the other crowds keep the shape');
  assert.ok(new Object3D().add(other).children.length);
});
