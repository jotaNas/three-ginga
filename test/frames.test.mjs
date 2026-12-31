import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AnimationClip, AnimationMixer, BufferGeometry, Float32BufferAttribute, Group, Matrix4, MeshBasicMaterial, Object3D, Quaternion, QuaternionKeyframeTrack, REVISION, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { Ginga, VERSION, solveTwoBone } from '../src/index.js';
import { mannequin, worldOf } from './mannequin.mjs';

const smooth = (x) => ((x = Math.min(1, Math.max(0, x))), x * x * (3 - 2 * x));
/** Between the wrist and the middle of the fingers. */
const palm = (body) => worldOf(body.bones.rightHand).add(worldOf(body.bones.rightFinger)).multiplyScalar(0.5);

/** One half of a high five: the hand goes up and back, swings to the meeting point and `over` metres past it, and comes down. */
function highFive(apart, over, swing = 0.22) {
  const m = mannequin();
  const bones = ['RightArm', 'RightForeArm', 'RightHand'].map((n) => m.getObjectByName(`mixamorig${n}`));
  const down = worldOf(bones[2]);
  const back = new Vector3(-0.3, 1.6, 0.05);
  const hit = new Vector3(0, 1.55, apart / 2 + over);
  const [up, met, away] = [0.4, 0.4 + swing, 0.44 + swing];
  const raised = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(0, -1, 0), new Vector3(1, 0, 0)));
  const at = (t) => {
    if (t < up) return [down.clone().lerp(back, smooth(t / up)).add(new Vector3(0, 0, 0.15 * Math.sin((Math.PI * t) / up))), smooth(t / up)];
    if (t < met) {
      const u = (t - up) / swing;
      const k = smooth(u / 0.9);
      return [new Vector3(back.x + (hit.x - back.x) * k, back.y + (hit.y - back.y) * k, back.z + (hit.z - back.z) * u * u), 1];
    }
    const k = smooth((t - away) / 0.4);
    return [hit.clone().lerp(down, k), 1 - k];
  };
  const times = [];
  const values = [[], [], []];
  for (let t = 0; t < away + 0.6; t += 1 / 240) {
    for (const b of bones) b.quaternion.identity();
    m.updateMatrixWorld(true);
    const [point, turn] = at(t);
    solveTwoBone(...bones, point);
    bones[2].quaternion.copy(bones[1].getWorldQuaternion(new Quaternion()).invert().multiply(new Quaternion().slerp(raised, turn)));
    times.push(t);
    bones.forEach((b, i) => values[i].push(...b.quaternion.toArray()));
  }
  return new AnimationClip('five', times.at(-1), bones.map((b, i) => new QuaternionKeyframeTrack(`${b.name}.quaternion`, times, values[i])));
}

/** Plays it from `late`, a share of a frame, and tells whether the palms ever changed sides and whether a frame shows them together. */
function clap(fps, clip, late, options, hold) {
  const g = new Ginga(options);
  const bodies = [0, 0.7].map((z) => {
    const m = mannequin();
    m.position.z = z;
    m.rotation.y = z ? Math.PI : 0;
    return g.add(m);
  });
  const mixers = bodies.map((b) => new AnimationMixer(b.model));
  for (const m of mixers) m.clipAction(clip).play();
  const held = hold && g.hold(bodies[0], 'rightHand', bodies[1], 'rightHand', hold);
  const seen = { swapped: false, together: false, held: false };
  let t = late / fps;
  for (const m of mixers) m.update(t);
  for (; t < clip.duration - 0.05; t += 1 / fps) {
    g.update(1 / fps);
    const way = palm(bodies[1]).sub(palm(bodies[0]));
    if (way.z < -0.02 && Math.hypot(way.x, way.y) < 0.2) seen.swapped = true;
    if (way.length() < 0.11) seen.together = true;
    if (held?.touching && held.weight > 0.5) seen.held = true;
    for (const m of mixers) m.update(1 / fps);
  }
  return seen;
}
/** The same clap, starting at eight moments of a frame. */
const claps = (...args) => Array.from({ length: 8 }, (_, i) => clap(args[0], args[1], i / 8, ...args.slice(2)));

test('a high five meets at any frame rate, and the palms never change sides', () => {
  for (const over of [0.03, 0.08, 0.14]) {
    const clip = highFive(0.7, over);
    for (const fps of [120, 60, 30, 20, 15]) {
      const seen = claps(fps, clip);
      assert.equal(seen.filter((s) => s.swapped).length, 0, `${over} m past each other, ${fps} fps`);
      assert.equal(seen.filter((s) => s.together).length, 8, `a frame with the palms together, ${over} m, ${fps} fps`);
    }
  }
});

test('without looking between frames, the same high five goes through', () => {
  const clip = highFive(0.7, 0.08);
  for (const fps of [60, 15]) assert.ok(claps(fps, clip, { swept: false }).every((s) => s.swapped), `${fps} fps`);
});

test('a hold catches a clap that fits between two frames', () => {
  const clip = highFive(0.7, 0.08, 0.12);
  for (const fps of [60, 30, 15]) assert.equal(claps(fps, clip, {}, { near: 0.15, fadeIn: 0.05 }).filter((s) => s.held).length, 8, `${fps} fps`);
});

test('at a low frame rate the arms still arrive with the clip', () => {
  const clip = highFive(0.7, 0.14);
  for (const fps of [20, 15]) {
    const body = new Ginga({ contact: false, self: false }).add(mannequin());
    const bare = mannequin();
    const g = new Ginga({ contact: false, self: false });
    g.bodies.push(body);
    const mixers = [body.model, bare].map((m) => new AnimationMixer(m));
    for (const m of mixers) m.clipAction(clip).play();
    let behind = 0;
    for (let t = 0; t < clip.duration - 0.05; t += 1 / fps) {
      g.update(1 / fps);
      bare.updateMatrixWorld(true);
      behind = Math.max(behind, worldOf(body.bones.rightHand).distanceTo(worldOf(bare.getObjectByName('mixamorigRightHand'))));
      for (const m of mixers) m.update(1 / fps);
    }
    assert.ok(behind < 0.05, `${behind} m behind at ${fps} fps`);
  }
});

/** Somebody with skin: a trunk `wide` to each side and `deep` to the front, in metres, and arms and legs. */
function person({ wide = 0.15, deep = 0.1, arm = 0.045 } = {}) {
  const m = mannequin();
  const bones = [];
  m.traverse((o) => o.isBone && bones.push(o));
  const at = [];
  const index = [];
  const tube = (from, to, x, z, whose = () => from) => {
    const [a, b] = [worldOf(from), worldOf(to)];
    for (let row = 0; row <= 12; row++) {
      const p = a.clone().lerp(b, row / 12);
      for (let i = 0; i < 24; i++) {
        at.push(p.x + Math.cos((i / 12) * Math.PI) * x, p.y, p.z + Math.sin((i / 12) * Math.PI) * z);
        index.push(bones.indexOf(whose(p.y)), 0, 0, 0);
      }
    }
  };
  const find = (n) => m.getObjectByName(`mixamorig${n}`);
  const spine = ['Spine2', 'Spine', 'Hips'].map(find);
  tube(find('Hips'), find('Neck'), wide, deep, (y) => spine.find((b) => worldOf(b).y <= y + 1e-6) ?? spine[2]);
  const crown = new Object3D();
  crown.position.y = 0.16;
  find('Head').add(crown);
  tube(find('Head'), crown, 0.06, 0.06);
  for (const s of ['Left', 'Right']) {
    tube(find(`${s}Arm`), find(`${s}ForeArm`), arm, arm);
    tube(find(`${s}ForeArm`), find(`${s}Hand`), arm * 0.8, arm * 0.8);
    tube(find(`${s}UpLeg`), find(`${s}Leg`), 0.07, 0.07);
    tube(find(`${s}Leg`), find(`${s}Foot`), 0.045, 0.045);
  }
  const skin = new BufferGeometry();
  skin.setAttribute('position', new Float32BufferAttribute(at, 3));
  skin.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4));
  skin.setAttribute('skinWeight', new Float32BufferAttribute(index.map((_, i) => (i % 4 ? 0 : 1)), 4));
  const mesh = new SkinnedMesh(skin, new MeshBasicMaterial());
  m.add(mesh);
  mesh.bind(new Skeleton(bones));
  return m;
}
/** Metres between the hips of two people who were put almost on the same spot, one in front of the other or side by side. */
function spacing(a, b, { aside = false, before, after } = {}) {
  const g = new Ginga();
  const world = new Group();
  world.add(a, b);
  before?.(world);
  world.updateMatrixWorld(true);
  const bodies = [a, b].map((m) => g.add(m));
  after?.(world);
  b.position.set(aside ? 0.3 : 0, 0, aside ? 0 : 0.1);
  if (!aside) b.rotation.y = Math.PI;
  for (let i = 0; i < 90; i++) g.update(1 / 60);
  for (const x of bodies) for (const e of x.ledger) assert.ok(Number.isFinite(e.bone.quaternion.w), 'a bone was lost');
  return worldOf(bodies[0].bones.hips).sub(worldOf(bodies[1].bones.hips)).setY(0).length();
}
const near = (x, y, slack, what) => assert.ok(Math.abs(x - y) < slack, `${what}: ${x} m, not ${y} m`);

test('two characters keep the distance that their own bodies ask for', () => {
  const slim = () => person({ deep: 0.08 });
  const stocky = () => person({ wide: 0.24, deep: 0.17 });
  near(spacing(slim(), slim()), 0.17, 0.015, 'two slim ones');
  near(spacing(slim(), stocky()), 0.26, 0.015, 'one of each');
  near(spacing(stocky(), stocky()), 0.35, 0.02, 'two stocky ones');
});

test('a tall one next to a short one', () => {
  const sized = (k) => {
    const m = person();
    m.scale.setScalar(k);
    return m;
  };
  // The trunk of the short one is as high as the thighs of the tall one: the two that meet are those.
  near(spacing(sized(1.25), sized(0.7)), 0.07 * 1.25 + 0.1 * 0.7 + 0.01, 0.015, 'face to face');
  // Side by side there are two arms between the two of them, and flesh gives a little.
  const beside = spacing(sized(1.25), sized(0.7), { aside: true });
  assert.ok(beside > 0.18 * (1.25 + 0.7), `shoulder to shoulder: ${beside} m`);
});

test('a scale in the root, before or after add(), or anywhere above it, keeps the proportions', () => {
  const usual = spacing(person(), person());
  const all = (k) => (world) => world.children.forEach((m) => m.scale.setScalar(k));
  for (const k of [0.01, 0.5, 3]) {
    // Put in place at the size it will have.
    const at = (options) => {
      const [a, b] = [person(), person()];
      const holder = new Group();
      holder.add(a, b);
      const g = new Ginga();
      options.before?.(holder);
      holder.updateMatrixWorld(true);
      const bodies = [a, b].map((m) => g.add(m));
      options.after?.(holder);
      const inside = options.parent ? 1 : k;
      b.position.z = 0.1 * inside;
      b.rotation.y = Math.PI;
      for (let i = 0; i < 90; i++) g.update(1 / 60);
      return worldOf(bodies[0].bones.hips).distanceTo(worldOf(bodies[1].bones.hips)) / k;
    };
    near(at({ before: all(k) }), usual, 0.01, `x${k} before add()`);
    near(at({ after: all(k) }), usual, 0.01, `x${k} after add()`);
    near(at({ after: (w) => w.scale.setScalar(k), parent: true }), usual, 0.01, `x${k} in the parent, after add()`);
  }
});

test('a character may appear from nothing and shrink back, and comes out whole', () => {
  const act = (scales) => {
    const g = new Ginga({ ground: 0, feet: true, weight: 1 });
    const [a, b] = [person(), person()].map((m) => g.add(m));
    b.model.position.set(0, 0, 0.25);
    const h = g.hold(a, 'rightHand', b, 'leftHand');
    const foot = g.plant(a, 'leftFoot');
    for (const k of scales) {
      a.model.scale.setScalar(k);
      a.reach('leftHand', new Vector3(0.2, 1, 0.2));
      g.update(1 / 60);
    }
    h.release();
    foot.release();
    a.model.scale.setScalar(1);
    b.model.position.set(3, 0, 0);
    for (let i = 0; i < 240; i++) g.update(1 / 60);
    for (const x of [a, b]) for (const e of x.ledger) assert.ok(Number.isFinite(e.bone.quaternion.w) && Number.isFinite(e.bone.position.x), 'a bone was lost');
    return a;
  };
  const steady = act(new Array(10).fill(1));
  const back = act([0, 0, 1e-6, 0.2, 0.6, 1, 1, 0.5, 0, 0]);
  back.ledger.forEach((e, i) => assert.ok(e.bone.quaternion.angleTo(steady.ledger[i].bone.quaternion) < 0.02, `${e.bone.name} did not come back`));
  assert.ok(Math.abs(back.scale - steady.scale) < 1e-6);
});

test('a model of size 0 cannot be measured, and says so', () => {
  const m = mannequin();
  m.scale.setScalar(0);
  assert.throws(() => new Ginga().add(m), /scale of the model is 0/);
});

test('people who stand still in a tight group do not tremble', () => {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const some = (n) => (random() - 0.5) * n;
  for (const fps of [60, 30]) {
    let worst = 0;
    for (let group = 0; group < 4; group++) {
      const g = new Ginga();
      const people = [0, 1, 2, 3].map((i) => {
        const m = person({ wide: 0.13 + random() * 0.08, deep: 0.09 + random() * 0.06 });
        m.scale.setScalar(0.7 + random() * 0.5);
        m.position.set((i % 2) * 0.34 + random() * 0.1, 0, Math.floor(i / 2) * 0.34 + random() * 0.1);
        m.rotation.y = random() * 6.28;
        m.updateMatrixWorld(true);
        const arm = () => [[0, [0.25 + some(0.6), -1, some(0.6)]]];
        const forearm = () => [[0, [0.1 + some(0.6), -0.7, 0.4 + some(0.6)]]];
        return { body: g.add(m), pose: { duration: 1, tracks: { leftUpperArm: arm(), rightUpperArm: arm(), leftLowerArm: forearm(), rightLowerArm: forearm() } } };
      });
      const seen = [];
      for (let i = 0; i < 4 * fps; i++) {
        for (const p of people) p.body.pose(p.pose, 0);
        g.update(1 / fps);
        seen.unshift(people.flatMap(({ body }) => ['leftHand', 'rightHand', 'hips'].map((k) => worldOf(body.bones[k]))));
        if (i > 3 * fps) seen[0].forEach((now, k) => (worst = Math.max(worst, now.clone().add(seen[2][k]).addScaledVector(seen[1][k], -2).length())));
        seen.length = Math.min(seen.length, 3);
      }
    }
    assert.ok(worst < 0.004, `${(worst * 1000).toFixed(1)} mm back and forth at ${fps} fps`);
  }
});

test('report() has what somebody else needs to see the same problem', () => {
  const g = new Ginga({ ground: 0, feet: true });
  const [ana, leo] = [person(), mannequin()];
  ana.name = 'Ana';
  ana.scale.setScalar(0.5);
  leo.scale.y = 1.2;
  leo.position.x = 0.1;
  g.add(ana);
  g.add(leo);
  for (let i = 0; i < 10; i++) g.update(1 / 15);
  const text = g.report();
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, version, 'the version in src/report.js is not the one in package.json');
  for (const fact of [`three-ginga ${version}`, `r${REVISION}`, '15 updates per second', '{"ground":0,"feet":true}', 'Ana', 'scale of the model 0.5', 'NOT UNIFORM', 'thickness from the skin', 'no skin to measure', 'deepest overlap now']) assert.ok(text.includes(fact), `"${fact}" is not in:\n${text}`);
});
