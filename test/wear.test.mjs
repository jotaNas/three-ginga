import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BufferAttribute, BufferGeometry, Group, MeshStandardMaterial, Ray, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { mannequin } from './mannequin.mjs';
import { drape, wrap, WORN_AT } from '../src/wear.js';

const boneOf = (root, name) => root.getObjectByName(`mixamorig${name}`);

/** A tube of skin around each limb of the mannequin, with soft weights around the joints, and a trunk. */
function dressed({ scale = 1, skirt = false, centimetres = false, bent = 0, radius = (t) => 0.082 - 0.040 * t } = {}) {
  const root = mannequin();
  for (const s of ['Left', 'Right']) if (bent) boneOf(root, `${s}Hand`).position.set(0, -0.25 * Math.cos(bent), 0.25 * Math.sin(bent));
  root.updateMatrixWorld(true);
  const bones = [];
  root.traverse((o) => o.isBone && bones.push(o));
  const at = (b) => new Vector3().setFromMatrixPosition(b.matrixWorld);
  const build = (tubes, name) => {
    const P = [], N = [], I = [], W = [], X = [];
    for (const { chain, radius, rows = 60, sides = 24 } of tubes) {
      const points = chain.map(at);
      const lengths = points.slice(1).map((p, i) => p.distanceTo(points[i]));
      const total = lengths.reduce((a, b) => a + b, 0);
      const base = P.length / 3;
      for (let y = 0; y <= rows; y++) {
        let d = (y / rows) * total;
        let k = 0;
        while (k < lengths.length - 1 && d > lengths[k]) d -= lengths[k++];
        const axis = points[k + 1].clone().sub(points[k]).normalize();
        const c = points[k].clone().addScaledVector(axis, d);
        const side = new Vector3(1, 0, 0).addScaledVector(axis, -axis.x).normalize();
        const other = new Vector3().crossVectors(axis, side);
        // Within 6 cm of a joint the skin is shared.
        const near = k + 1 < lengths.length && lengths[k] - d < 0.06 ? [k, k + 1, 0.5 - (lengths[k] - d) / 0.12] : k > 0 && d < 0.06 ? [k, k - 1, 0.5 - d / 0.12] : [k, k, 0];
        for (let i = 0; i <= sides; i++) {
          const a = (i / sides) * 2 * Math.PI;
          const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a));
          const r = typeof radius === 'function' ? radius(y / rows) : radius;
          P.push(...c.clone().addScaledVector(n, r).toArray());
          N.push(...n.toArray());
          I.push(bones.indexOf(chain[near[0]]), bones.indexOf(chain[near[1]]), 0, 0);
          W.push(1 - near[2], near[2], 0, 0);
        }
      }
      for (let y = 0; y < rows; y++) for (let i = 0; i < sides; i++) { const a = base + y * (sides + 1) + i, c = a + sides + 1; X.push(a, c, a + 1, a + 1, c, c + 1); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(N), 3));
    g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(I), 4));
    g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(W), 4));
    g.setIndex(X);
    const mesh = new SkinnedMesh(g, new MeshStandardMaterial());
    mesh.name = name;
    root.add(mesh);
    mesh.updateMatrixWorld(true);
    mesh.bind(new Skeleton(bones));
    return mesh;
  };
  const b = (n) => boneOf(root, n);
  const skin = build([
    ...['Left', 'Right'].flatMap((s) => [
      { chain: [b(`${s}UpLeg`), b(`${s}Leg`), b(`${s}Foot`)], radius },
      { chain: [b(`${s}Arm`), b(`${s}ForeArm`), b(`${s}Hand`), b(`${s}HandMiddle2`)], radius: (t) => 0.045 - 0.018 * t },
    ]),
  ], 'skin');
  let cloth = null;
  if (skirt) {
    // From the waist to the middle of the thigh, moved by the hips alone, as many are when they come from a shop.
    const P = [], I = [], W = [], X = [], rows = 24, sides = 48;
    for (let y = 0; y <= rows; y++) for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * 2 * Math.PI, t = y / rows;
      P.push(Math.cos(a) * (0.182 + 0.04 * t), 1.0 - 0.42 * t, Math.sin(a) * (0.105 + 0.045 * t));
      I.push(bones.indexOf(b('Hips')), 0, 0, 0);
      W.push(1, 0, 0, 0);
    }
    for (let y = 0; y < rows; y++) for (let i = 0; i < sides; i++) { const a = y * (sides + 1) + i, c = a + sides + 1; X.push(a, a + 1, c, a + 1, c + 1, c); }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(I), 4));
    g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(W), 4));
    g.setIndex(X);
    g.computeVertexNormals();
    cloth = new SkinnedMesh(g, new MeshStandardMaterial());
    root.add(cloth);
    cloth.bind(skin.skeleton, skin.bindMatrix);
  }
  if (centimetres) {
    // As a file from Mixamo comes: the bones in centimetres under a node scaled by 0.01, and the vertices in metres.
    const armature = new Group();
    armature.scale.setScalar(0.01);
    const inside = [...root.children];
    root.add(armature);
    for (const o of inside) armature.add(o);
    for (const o of bones) o.position.multiplyScalar(100);
    root.updateMatrixWorld(true);
    skin.skeleton.calculateInverses();
  }
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  return { root, skin, cloth, b };
}
const posed = (mesh, i, p = new Vector3()) => {
  p.fromBufferAttribute(mesh.geometry.attributes.position, i);
  (mesh.applyBoneTransform ?? mesh.boneTransform).call(mesh, i, p);
  return p.applyMatrix4(mesh.matrixWorld);
};
/** Metres from each vertex of `worn` to the closest vertex of the skin. */
const gaps = (worn, skin) => {
  const S = Array.from({ length: skin.geometry.attributes.position.count }, (_, i) => posed(skin, i));
  return Array.from({ length: worn.geometry.attributes.position.count }, (_, i) => { const p = posed(worn, i); return Math.min(...S.map((s) => s.distanceTo(p))); });
};

test('a knee pad is made around the knee, closed at both ends', () => {
  const { root, skin, b } = dressed();
  const pad = wrap(root, 'leftKnee', { above: 0.08, below: 0.09, thickness: 0.006 });
  assert.equal(pad.parent, skin.parent);
  assert.equal(pad.skeleton, skin.skeleton);
  const knee = new Vector3().setFromMatrixPosition(b('LeftLeg').matrixWorld);
  const P = pad.geometry.attributes.position;
  const y = Array.from({ length: P.count }, (_, i) => posed(pad, i).y - knee.y);
  assert.ok(Math.abs(Math.max(...y) - 0.08) < 0.004 && Math.abs(Math.min(...y) + 0.09) < 0.004, `${Math.max(...y)} ${Math.min(...y)}`);
  for (let i = 0; i < P.count; i++) {
    const w = [0, 1, 2, 3].reduce((s, k) => s + pad.geometry.attributes.skinWeight.array[i * 4 + k], 0);
    assert.ok(Math.abs(w - 1) < 1e-5);
  }
  assert.ok(!Array.from(P.array).some((x) => !Number.isFinite(x)));
});

test('it follows the knee when it bends, and stays outside', () => {
  const { root, skin, b } = dressed();
  const pad = wrap(root, 'rightKnee', { thickness: 0.006, pad: 0.012 });
  const count = pad.geometry.attributes.position.count;
  for (const angle of [0, 0.9, 1.7]) {
    b('RightUpLeg').rotation.x = -angle * 0.6;
    b('RightLeg').rotation.x = angle;
    root.updateMatrixWorld(true);
    // The axis of the limb in the pose: a point of the pad is farther from it than the skin beside it.
    const g = gaps(pad, skin);
    // Behind a knee that is bent all the way, calf and thigh meet: there is no room there for anybody's knee pad.
    const middle = g.filter((_, i) => { const [x, y] = [pad.geometry.attributes.uv.getX(i), pad.geometry.attributes.uv.getY(i)]; return y > 0.15 && y < 0.85 && (angle < 1.2 || x < 0.3 || x > 0.7); });
    assert.ok(Math.min(...middle) > 0.003, `${angle}: ${Math.min(...middle)}`);
    // The skin gets thin at the joint and the pad does not, so there is some air under the kneecap.
    assert.ok(Math.max(...middle) < 0.045, `${angle}: ${Math.max(...middle)}`);
  }
  assert.ok(count > 500);
});

test('the padding is on the front of the knee and on the back of the elbow', () => {
  const { root } = dressed();
  for (const [where, sign] of [['leftKnee', 1], ['leftElbow', -1]]) {
    const thin = wrap(root, where);
    const thick = wrap(root, where, { pad: 0.02 });
    let far = 0;
    const all = new Vector3();
    for (let i = 0; i < thin.geometry.attributes.position.count; i++) {
      const d = posed(thick, i).sub(posed(thin, i));
      far = Math.max(far, d.length());
      all.add(d);
    }
    assert.ok(Math.abs(far - 0.02) < 0.002, `${far}`);
    assert.ok(all.normalize().z * sign > 0.95, `${where}: ${all.z}`);
  }
});

test('it has the size of whoever wears it', () => {
  const tall = (o) => { const y = Array.from({ length: o.geometry.attributes.position.count }, (_, i) => posed(o, i).y); return Math.max(...y) - Math.min(...y); };
  const a = tall(wrap(dressed().root, 'leftKnee'));
  const b = tall(wrap(dressed({ scale: 0.6 }).root, 'leftKnee'));
  assert.ok(Math.abs(b / a - 0.6) < 0.01, `${b / a}`);
});

test('every joint can be dressed, and a wrong name says which ones exist', () => {
  const { root } = dressed();
  for (const where of WORN_AT) assert.ok(wrap(root, where, { above: 0.05, below: where.endsWith('Ankle') ? -0.01 : 0.03 }).isSkinnedMesh, where);
  assert.throws(() => wrap(root, 'leftNose'), /leftElbow/);
});

const lift = ({ root, b }, left, right) => {
  b('LeftUpLeg').rotation.x = -left;
  b('RightUpLeg').rotation.x = -right;
  root.updateMatrixWorld(true);
};

test('a skirt moved by the hips has the legs through it, and drape takes them out', () => {
  const alone = dressed({ skirt: true });
  const plain = drape(alone.root, alone.cloth, { follow: 0 });
  const it = dressed({ skirt: true });
  const hem = drape(it.root, it.cloth);
  for (const [l, r, most = 0.01] of [[0.5, -0.35], [0.95, -0.5], [1.4, 0.1], [-0.4, 0.8], [1.5, 1.5, 0.03]]) {
    lift(alone, l, r);
    lift(it, l, r);
    plain.update(0);
    hem.update(0);
    const before = plain.pierced(false);
    const after = hem.pierced();
    assert.ok(before > 0.05, `${l} ${r}: without it ${before}`);
    assert.ok(after < most, `${l} ${r}: ${before} -> ${after}`);
  }
});

test('measured from outside: the skin of the thighs stays under the skirt', () => {
  /** Skin of the thighs with cloth between it and its own bone. */
  const out = ({ root, skin, cloth, b }, hem, pushed, only = null) => {
    const { position, skinIndex } = skin.geometry.attributes;
    const index = cloth.geometry.index.array;
    const at = Array.from({ length: cloth.geometry.attributes.position.count }, (_, i) => hem.vertex(i, new Vector3(), pushed).applyMatrix4(cloth.matrixWorld));
    const ray = new Ray();
    const hit = new Vector3();
    const list = [];
    for (const side of ['Left', 'Right']) {
      const bone = b(`${side}UpLeg`);
      const k = skin.skeleton.bones.indexOf(bone);
      const from = new Vector3().setFromMatrixPosition(bone.matrixWorld);
      const way = new Vector3().setFromMatrixPosition(b(`${side}Leg`).matrixWorld).sub(from);
      for (let i = 0; i < position.count; i += 3) {
        if (skinIndex.getX(i) !== k || (only && !only.has(i))) continue;
        const p = posed(skin, i);
        const u = p.clone().sub(from).dot(way) / way.lengthSq();
        if (u < 0 || u > 1) continue;
        ray.origin.copy(from).addScaledVector(way, u);
        const far = p.distanceTo(ray.origin);
        ray.direction.copy(p).sub(ray.origin).normalize();
        let first = Infinity;
        for (let f = 0; f < index.length; f += 3) if (ray.intersectTriangle(at[index[f]], at[index[f + 1]], at[index[f + 2]], false, hit)) first = Math.min(first, hit.distanceTo(ray.origin));
        if (only ? first < far - 0.001 : first < Infinity && first > far) list.push(i);
      }
    }
    return list;
  };
  const it = dressed({ skirt: true });
  const plain = drape(it.root, it.cloth, { follow: 0, lag: 0 });
  const covered = new Set(out(it, plain, false));
  assert.ok(covered.size > 100, `${covered.size}`);
  const other = dressed({ skirt: true });
  const hem = drape(other.root, other.cloth);
  for (const [l, r] of [[0.6, -0.4], [1.0, -0.2], [1.4, 0], [1.4, 1.4]]) {
    lift(it, l, r);
    lift(other, l, r);
    plain.update(0);
    hem.update(0);
    const [before, after] = [out(it, plain, false, covered), out(other, hem, true, covered)].map((x) => x.length / covered.size);
    assert.ok(before > 0.03 && after < 0.01, `${l} ${r}: ${before} -> ${after}`);
  }
});

test('the knee pad does not get thin when the knee bends', () => {
  const { root, b } = dressed();
  const pad = wrap(root, 'leftKnee');
  const { uv, position } = pad.geometry.attributes;
  const knee = () => new Vector3().setFromMatrixPosition(b('LeftLeg').matrixWorld);
  const front = Array.from({ length: position.count }, (_, i) => i).filter((i) => uv.getX(i) === 0 && uv.getY(i) > 0.1 && uv.getY(i) < 0.9);
  const was = front.map((i) => posed(pad, i).distanceTo(knee()));
  for (const angle of [1, 2]) {
    b('LeftLeg').rotation.x = angle;
    root.updateMatrixWorld(true);
    front.forEach((i, k) => assert.ok(Math.abs(posed(pad, i).distanceTo(knee()) - was[k]) < 0.001, `${angle} ${i}`));
  }
});

test('somebody modelled with the elbows bent gets a pad without a fold', () => {
  const { root, skin, b } = dressed({ bent: 0.8 });
  const pad = wrap(root, 'leftElbow', { above: 0.07, below: 0.07 });
  const sides = 41;
  const elbow = new Vector3().setFromMatrixPosition(b('LeftForeArm').matrixWorld);
  const down = new Vector3().setFromMatrixPosition(b('LeftHand').matrixWorld).sub(elbow).normalize();
  const up = new Vector3().setFromMatrixPosition(b('LeftArm').matrixWorld).sub(elbow).normalize();
  const along = down.clone().sub(up).normalize();
  const count = pad.geometry.attributes.position.count;
  for (let i = 0; i + sides < count; i++) {
    const step = posed(pad, i + sides).sub(posed(pad, i));
    // The two rows at each mouth are the thickness of the edge.
    const y = pad.geometry.attributes.uv.getY(i);
    if (y > 0.06 && y < 0.94) assert.ok(step.dot(along) > 0, `${i}: ${step.dot(along)}`);
  }
  const g = gaps(pad, skin).filter((_, i) => pad.geometry.attributes.uv.getY(i) > 0.15 && pad.geometry.attributes.uv.getY(i) < 0.85);
  assert.ok(Math.min(...g) > 0.002 && Math.max(...g) < 0.025, `${Math.min(...g)} ${Math.max(...g)}`);
});

test('the tail of a coat behind the knee is not part of the leg', () => {
  const { root, skin } = dressed();
  const alone = wrap(root, 'leftKnee');
  // A strip of cloth that hangs 14 cm behind the knee and moves with the thigh.
  const at = new Vector3().setFromMatrixPosition(boneOf(root, 'LeftLeg').matrixWorld);
  const g = new BufferGeometry();
  const P = [[-0.03, 0.2], [0.03, 0.2], [-0.03, -0.03], [0.03, -0.03]].flatMap(([x, y]) => [at.x + x, at.y + y, at.z - 0.14]);
  g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(16).map((_, i) => (i % 4 ? 0 : skin.skeleton.bones.indexOf(boneOf(root, 'LeftUpLeg')))), 4));
  g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(16).map((_, i) => (i % 4 ? 0 : 1)), 4));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  const tail = new SkinnedMesh(g, new MeshStandardMaterial());
  root.add(tail);
  tail.bind(skin.skeleton, skin.bindMatrix);
  const pad = wrap(root, 'leftKnee');
  for (let i = 0; i < pad.geometry.attributes.position.count; i++) assert.ok(posed(pad, i).distanceTo(posed(alone, i)) < 0.003, `${i}`);
});

test('the same material on two pads is copied once, and the first one stays as it was', () => {
  const { root } = dressed();
  const mine = new MeshStandardMaterial({ color: '#1446b4' });
  const [a, b] = ['leftWrist', 'rightWrist'].map((w) => wrap(root, w, { material: mine }));
  assert.equal(a.material, b.material);
  assert.notEqual(a.material, mine);
  assert.equal(a.material.color.getHexString(), '1446b4');
  const shader = { uniforms: {}, vertexShader: 'void main() {\n#include <skinning_vertex>\n}' };
  a.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader, /gingaJoint/);
  assert.equal(wrap(root, 'leftElbow', { material: a.material }).material, a.material);
});

test('it is the same for a file with its bones in centimetres', () => {
  const [a, b] = [false, true].map((centimetres) => dressed({ skirt: true, centimetres }));
  const [one, two] = [a, b].map((x) => drape(x.root, x.cloth));
  const [pad, other] = [a, b].map((x) => wrap(x.root, 'leftKnee', { pad: 0.01 }));
  for (const x of [a, b]) lift(x, 1.1, -0.4);
  one.update(0);
  two.update(0);
  assert.ok(two.pierced() < 0.01 && two.pierced(false) > 0.05, `${two.pierced(false)} -> ${two.pierced()}`);
  const p = new Vector3();
  const q = new Vector3();
  for (let i = 0; i < a.cloth.geometry.attributes.position.count; i += 7) {
    one.vertex(i, p).applyMatrix4(a.cloth.matrixWorld);
    two.vertex(i, q).applyMatrix4(b.cloth.matrixWorld);
    assert.ok(p.distanceTo(q) < 1e-4, `${i}: ${p.distanceTo(q)}`);
  }
  // The row right at the joint can be read from either side of it.
  for (let i = 0; i < pad.geometry.attributes.position.count; i += 7) if (Math.abs(pad.geometry.attributes.uv.getY(i) - 0.5) > 0.06) assert.ok(posed(pad, i).distanceTo(posed(other, i)) < 5e-4, `${i}: ${posed(pad, i).distanceTo(posed(other, i))}`);
});

test('it goes straight across a hollow, and never into the skin', () => {
  // A limb with a step at the knee, as on a robot or a body made of pieces.
  const lumpy = dressed({ radius: (t) => (Math.abs(t - 0.5) < 0.035 ? 0.068 : 0.050) });
  const pad = wrap(lumpy.root, 'leftKnee', { thickness: 0.004 });
  const { position, uv } = pad.geometry.attributes;
  const knee = new Vector3().setFromMatrixPosition(lumpy.b('LeftLeg').matrixWorld);
  const sides = 41;
  let steepest = 0;
  for (let i = sides * 5; i < position.count - sides * 6; i++) {
    const [p, q] = [posed(pad, i), posed(pad, i + sides)];
    const far = (x) => Math.hypot(x.x - knee.x, x.z - knee.z);
    assert.ok(far(p) > (Math.abs(p.y - knee.y) < 0.024 ? 0.068 : 0.050), `${uv.getY(i)}: ${far(p)}`);
    steepest = Math.max(steepest, Math.abs(far(p) - far(q)) / p.distanceTo(q));
  }
  assert.ok(steepest < 0.75, `${steepest}`);
});

test('standing still, the skirt keeps its shape', () => {
  const it = dressed({ skirt: true });
  const P = it.cloth.geometry.attributes.position;
  const was = Array.from({ length: P.count }, (_, i) => new Vector3().fromBufferAttribute(P, i));
  const hem = drape(it.root, it.cloth);
  const p = new Vector3();
  let most = 0;
  for (let i = 0; i < P.count; i++) most = Math.max(most, hem.vertex(i, p).distanceTo(was[i]));
  assert.ok(most < 0.001, `${most}`);
});

test('the hem stays behind when the character moves off, and settles', () => {
  const it = dressed({ skirt: true });
  const hem = drape(it.root, it.cloth);
  let back = 0;
  for (let f = 0; f < 40; f++) {
    it.root.position.z += 4 / 60;
    it.root.updateMatrixWorld(true);
    hem.update(1 / 60);
    back = Math.min(back, hem.spring.bend.z);
  }
  assert.ok(back < -0.01 && back > -0.08, `${back}`);
  for (let f = 0; f < 120; f++) hem.update(1 / 60);
  assert.ok(hem.spring.bend.length() < 0.001, `${hem.spring.bend.length()}`);
  // A respawn is not a gust of wind.
  it.root.position.z += 50;
  it.root.updateMatrixWorld(true);
  hem.update(1 / 60);
  assert.ok(hem.spring.bend.length() < 0.001);
});

test('the shader is added to the material, keeps what was there, and dispose gives everything back', () => {
  const it = dressed({ skirt: true });
  const mine = it.cloth.material;
  let called = 0;
  mine.onBeforeCompile = () => called++;
  const { geometry } = it.cloth;
  const { skinIndex, position } = geometry.attributes;
  const hem = drape(it.root, it.cloth);
  assert.notEqual(it.cloth.material, mine);
  // Somebody else may be wearing the same geometry.
  assert.equal(geometry.attributes.skinIndex, skinIndex);
  assert.equal(geometry.attributes.gingaFree, undefined);
  assert.equal(it.cloth.geometry.attributes.position, position);
  const shader = { uniforms: {}, vertexShader: 'varying vec3 vNormal;\nvoid main() {\n#include <begin_vertex>\n#include <skinning_vertex>\n}' };
  it.cloth.material.onBeforeCompile(shader);
  assert.equal(called, 1);
  assert.match(shader.vertexShader, /gingaFree/);
  assert.ok(shader.uniforms.gingaLimb.value.length === 4);
  hem.dispose();
  assert.equal(it.cloth.material, mine);
  assert.equal(it.cloth.geometry, geometry);
  assert.equal(geometry.attributes.position, position);
});

test('of a shirt, only what is below the waist is loose', () => {
  const it = dressed({ skirt: true });
  // From the chest to a hand below the hips.
  const P = it.cloth.geometry.attributes.position;
  for (let i = 0; i < P.count; i++) P.setY(i, 1.35 - ((1.0 - P.getY(i)) / 0.42) * 0.55);
  const was = Array.from({ length: P.count }, (_, i) => new Vector3().fromBufferAttribute(P, i));
  const hem = drape(it.root, it.cloth);
  lift(it, 1.2, 0);
  hem.update(0);
  let moved = 0;
  for (let i = 0; i < P.count; i++) {
    const far = hem.vertex(i).distanceTo(was[i]);
    if (was[i].y > 1.03) assert.ok(far < 1e-6, `${was[i].y}: ${far}`);
    moved = Math.max(moved, far);
  }
  assert.ok(moved > 0.05, `${moved}`);
  const short = dressed({ skirt: true });
  const Q = short.cloth.geometry.attributes.position;
  for (let i = 0; i < Q.count; i++) Q.setY(i, Q.getY(i) + 0.5);
  assert.throws(() => drape(short.root, short.cloth), /above the hips/);
});

test('a dress to the ankles takes the shins too', () => {
  const it = dressed({ skirt: true });
  const P = it.cloth.geometry.attributes.position;
  for (let i = 0; i < P.count; i++) P.setY(i, 1.0 - ((1.0 - P.getY(i)) / 0.42) * 0.85);
  const hem = drape(it.root, it.cloth, { limbs: ['leftThigh', 'rightThigh', 'leftShin', 'rightShin'] });
  for (const [l, r, bend] of [[0.7, -0.3, 0.6], [1.1, 0, 1.2], [-0.4, 0.5, 0.3]]) {
    it.b('LeftLeg').rotation.x = bend;
    it.b('RightLeg').rotation.x = bend * 0.5;
    lift(it, l, r);
    hem.update(0);
    assert.ok(hem.pierced(false) > 0.05 || hem.pierced() < 0.01);
    assert.ok(hem.pierced() < 0.03, `${l} ${r} ${bend}: ${hem.pierced(false)} -> ${hem.pierced()}`);
  }
});
